import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { SetupApi, HttpError } from './setup.ts';
import { describeWrite, landed } from './setup-describe.ts';

const GEQ = (on: number) => `<?xml version="1.0" encoding="utf-8"?>\n<GraphicEQ><Headphone><Inserted>2</Inserted><Enable>2</Enable></Headphone><Enable>${on}</Enable><SpeakerPreset display="3"/></GraphicEQ>`;
const ON = '<GraphicEQ><Enable>1</Enable></GraphicEQ>';

test('landed: compares a written payload with the page read back', () => {
  assert.equal(landed(ON, GEQ(1)), true);
  assert.equal(landed(ON, GEQ(2)), false); // not fooled by the headphone one
  assert.equal(landed('<GraphicEQ><Enable>2</Enable></GraphicEQ>', GEQ(1)), false);
  assert.equal(landed('<GraphicEQ><SpeakerSelection>2</SpeakerSelection></GraphicEQ>', GEQ(2)), null); // not on the page
  const levels = '<Levels mode="normal"><List><Speaker index="1" display="3">30</Speaker><Speaker index="30" display="3">-30</Speaker></List></Levels>';
  assert.equal(landed('<List><Speaker index="1">30</Speaker><Speaker index="30">-30</Speaker></List>', levels), true);
  assert.equal(landed('<List><Speaker index="1">30</Speaker><Speaker index="30">0</Speaker></List>', levels), false);
  const cfg = '<SpeakerConfig><Speaker index="1"><Value>2</Value><List>1</List><List>2</List></Speaker></SpeakerConfig>';
  assert.equal(landed('<Speaker index="1">2</Speaker>', cfg), true);
  assert.equal(landed('<Speaker index="1">1</Speaker>', cfg), false);
  const xo = '<Crossovers><All display="2">80</All><List><Speaker index="1" display="3">100</Speaker></List><SelectableValue><List><Item>40</Item></List></SelectableValue></Crossovers>';
  assert.equal(landed('<Speaker index="1">100</Speaker>', xo), true);
  assert.equal(landed('<FrontSpeaker>1</FrontSpeaker>', '<FrontSpeaker>1<SpeakerPreset display="3"/></FrontSpeaker>'), true);
  assert.equal(landed('<SpeakerPreset>2</SpeakerPreset>', '<SpeakerPreset>1</SpeakerPreset>'), false);
});

test('describeWrite says what a write does', () => {
  assert.equal(describeWrite('audio', 10, ON), 'turn on Graphic EQ');
  assert.equal(describeWrite('speakers', 11, '<SpeakerPreset>2</SpeakerPreset>'), "switch to the receiver's Preset 2");
  assert.equal(describeWrite('speakers', 5, '<List><Speaker index="1">30</Speaker><Speaker index="30">-25</Speaker></List>'), 'set speaker levels (C +3 dB, SW -2.5 dB)');
  assert.equal(describeWrite('speakers', 7, '<SubwooferMode>1</SubwooferMode>'), 'change bass settings (Subwoofer Mode: 1)');
});

/** A SetupApi whose receiver refuses the first `refusals` writes (`sticks`: it makes the change even so). */
async function fake(refusals: number, { sticks = false, error = new HttpError(502, 'receiver returned error 500', true) } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'setup-'));
  const r = { on: 2, writes: 0, log: [] as string[] };
  const api = new SetupApi('127.0.0.1', dir, { log: (m) => r.log.push(m), context: () => 'mode STEREO', wait: async () => {} });
  (api as any).request = async (p: string) => {
    if (!p.includes('/set_config')) return GEQ(r.on);
    r.writes++;
    const ok = r.writes > refusals;
    if (ok || sticks) r.on = Number(decodeURIComponent(p).match(/<Enable>(\d)/)![1]);
    if (!ok) throw error;
    return '';
  };
  return { api, r, done: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('a refused setup write is read back and repeated', async () => {
  let f = await fake(1);
  await f.api.set('audio', 10, ON, -10);
  assert.deepEqual([f.r.writes, f.r.on], [2, 1]);
  assert.match(f.r.log[0], /try 1 of 3.*turn on Graphic EQ.*not changed; mode STEREO/);
  await f.done();

  f = await fake(9, { sticks: true }); // refused, but the change is there: no second write, no error
  await f.api.set('audio', 10, ON, -10);
  assert.equal(f.r.writes, 1);
  await f.done();

  f = await fake(9);
  await assert.rejects(f.api.set('audio', 10, ON, -10), (e: HttpError) => e.refused && e.status === 502
    && e.message === "Couldn't turn on Graphic EQ (receiver returned error 500, 3 tries, setting not changed)");
  assert.equal(f.r.writes, 3);
  await f.done();

  f = await fake(9, { error: new HttpError(504, 'receiver did not answer') }); // no answer: don't repeat
  await assert.rejects(f.api.set('audio', 10, ON, -10), (e: HttpError) => !e.refused && e.status === 504 && /^Couldn't turn on Graphic EQ \(receiver did not answer\)$/.test(e.message));
  assert.equal(f.r.writes, 1);
  await f.done();
});
