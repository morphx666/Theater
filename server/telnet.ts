// Persistent telnet connection to the receiver with a paced command queue.
// Falls back to HTTP (port 8080) for sending when telnet is unavailable.

import net from 'node:net';
import { EventEmitter } from 'node:events';

const GAP_MS = 80; // receiver needs >= 50 ms between commands
const QUIET_MS = 15_000; // ask PW? after this long without hearing from the receiver
const PROBE_MS = 3_000; // something was sent and nothing came back: ask PW? to be sure
const DEAD_MS = 10_000; // still nothing: the link is dead, or the receiver is still starting up

/**
 * Events: 'status' (true once the receiver answers on a new connection, false when that ends), 'line',
 * 'reach' ('starting' | 'down': why the last attempt failed), 'warn'.
 *
 * After a power cut the receiver's network side comes back long before its control services: the port refuses
 * connections, or accepts them and answers nothing. So `ready` waits for a first reply, and a link that stops
 * answering is dropped (power cuts don't close the socket).
 */
export class AvrTelnet extends EventEmitter {
  connected = false; // TCP connection open (commands go to it)
  ready = false; // and the receiver has answered on it
  private sock: net.Socket | null = null;
  private buf = '';
  private queue: string[] = [];
  private sending = false;
  private lastRx = Date.now();
  private waitSince = 0; // first write not yet followed by any reply (0: none)
  private probed = false;
  private why = ''; // why the current connection failed: an error code, or 'silent'
  private retryMs = 1000;
  private stopped = false;
  private keepalive: NodeJS.Timeout | null = null;
  private host: string;
  private port: number;
  private httpPort: number;

  constructor(host: string, port = 23, httpPort = 8080) {
    super();
    this.host = host;
    this.port = port;
    this.httpPort = httpPort;
  }

  start(): void {
    this.stopped = false;
    this.connect();
    this.keepalive = setInterval(() => this.checkAlive(), 1000);
  }

  private checkAlive(): void {
    if (!this.connected) return;
    const now = Date.now();
    if (this.waitSince && now - this.waitSince > DEAD_MS) {
      this.emit('warn', this.ready ? 'telnet: no reply from the receiver; reconnecting' : 'telnet: connected, but the receiver does not answer yet');
      this.why = 'silent';
      this.sock?.destroy();
      return;
    }
    if (this.waitSince && !this.probed && now - this.waitSince > PROBE_MS) { this.probed = true; this.probe(); }
    else if (!this.waitSince && !this.queue.length && now - this.lastRx > QUIET_MS) this.probe();
  }

  /** PW? is always answered while the receiver runs (standby too); put it ahead of anything queued. */
  private probe(): void {
    if (!this.queue.includes('PW?')) this.queue.unshift('PW?');
    this.pump();
  }

  stop(): void {
    this.stopped = true;
    if (this.keepalive) clearInterval(this.keepalive);
    this.sock?.destroy();
  }

  private connect(): void {
    const sock = net.createConnection({ host: this.host, port: this.port });
    this.sock = sock;
    sock.setNoDelay(true);
    sock.setTimeout(8000, () => { if (!this.connected) sock.destroy(); });
    this.why = '';
    sock.on('connect', () => {
      sock.setTimeout(0);
      this.connected = true;
      this.ready = false;
      this.waitSince = 0;
      this.probed = false;
      this.lastRx = Date.now();
      this.probe(); // ready once it answers
    });
    sock.on('data', (d) => {
      this.lastRx = Date.now();
      this.waitSince = 0;
      this.probed = false;
      if (!this.ready) {
        this.ready = true;
        this.retryMs = 1000;
        this.emit('status', true);
      }
      this.buf += d.toString('latin1');
      let i: number;
      while ((i = this.buf.indexOf('\r')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (line.trim()) this.emit('line', line);
      }
    });
    const onDown = () => {
      if (this.sock !== sock) return;
      const was = this.ready;
      const why = this.why || (this.connected ? 'closed' : '');
      this.connected = false;
      this.ready = false;
      this.waitSince = 0;
      this.sock = null;
      this.buf = '';
      if (was) this.emit('status', false);
      // The address answers but the service doesn't (yet): the receiver is starting up. A link that was working
      // and went quiet, or no answer at all: it's off the network (power cut, unplugged).
      const starting = (!was && (why === 'silent' || why === 'closed')) || why === 'ECONNREFUSED' || why === 'ECONNRESET';
      this.emit('reach', starting ? 'starting' : 'down');
      if (!this.stopped) {
        setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, starting ? 4000 : 15_000);
      }
    };
    sock.on('error', (e: NodeJS.ErrnoException) => { if (this.sock === sock) this.why ||= e.code ?? 'error'; });
    sock.on('close', onDown);
  }

  /** Queue a command. Duplicate queued queries are collapsed. */
  send(cmd: string): void {
    if (cmd.endsWith('?') && this.queue.includes(cmd)) return;
    // Collapse consecutive absolute volume sets: only the latest matters.
    if (/^(MV|Z2)\d{2,3}$/.test(cmd)) {
      const pre = cmd.slice(0, 2);
      this.queue = this.queue.filter((q) => !(q.startsWith(pre) && /^\d{2,3}$/.test(q.slice(2))));
    }
    this.queue.push(cmd);
    this.pump();
  }

  sendMany(cmds: string[]): void {
    for (const c of cmds) this.send(c);
  }

  private async pump(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const cmd = this.queue.shift()!;
        if (this.connected && this.sock) {
          this.sock.write(cmd + '\r', 'latin1');
          this.waitSince ||= Date.now(); // the receiver answers nearly everything; checkAlive() watches
        } else if (!cmd.endsWith('?')) {
          await this.sendHttp(cmd); // queries are useless over HTTP (empty reply)
        }
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
    } finally {
      this.sending = false;
    }
  }

  private async sendHttp(cmd: string): Promise<void> {
    const url = `http://${this.host}:${this.httpPort}/goform/formiPhoneAppDirect.xml?${encodeURIComponent(cmd).replace(/%2F/g, '/')}`;
    try {
      await fetch(url, { signal: AbortSignal.timeout(4000) });
    } catch (e) {
      this.emit('warn', `HTTP send failed for ${cmd}: ${(e as Error).message}`);
    }
  }
}
