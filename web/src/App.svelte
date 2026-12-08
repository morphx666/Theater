<script>
  import { avr, connect, send, toast, receiverUp } from './lib/avr.svelte.js';
  import Icon from './lib/Icon.svelte';
  import Home from './pages/Home.svelte';
  import Section from './pages/Section.svelte';
  import Setup from './pages/Setup.svelte';
  import { ui, homeIds, panelOption } from './lib/layout.svelte.js';
  import VolumeMini from './lib/VolumeMini.svelte';
  import { cubicOut } from 'svelte/easing';
  import IdleDimmer from './lib/IdleDimmer.svelte';
  import PresetConfirm from './lib/PresetConfirm.svelte';
  import RunBubble from './lib/automation/RunBubble.svelte';
  import { accent, applyAccent } from './lib/accent.svelte.js';

  const PAGES = [
    { id: 'home', label: 'Home', icon: 'home', comp: Home },
    { id: 'sound', label: 'Audio', icon: 'sliders', comp: Section },
    { id: 'video', label: 'Video', icon: 'tv', comp: Section },
    { id: 'speakers', label: 'Speakers', icon: 'speaker', comp: Section },
    { id: 'zones', label: 'Zone 2', icon: 'zones', comp: Section },
    { id: 'remote', label: 'Remote', icon: 'remote', comp: Section },
    { id: 'setup', label: 'Setup', icon: 'gear', comp: Setup },
  ];

  // #<page>, or #setup/<tab> to open a Setup tab (used by the links on Home panels),
  // or #setup/app/rule/<id> to open the automation editor over the page (id "new" for a new rule).
  function fromHash() {
    const [p, sub, kind, id] = (location.hash.slice(1) || 'home').split('/');
    if (p === 'setup' && sub) ui.setupTab = sub;
    ui.rule = p === 'setup' && kind === 'rule' ? decodeURIComponent(id || 'new') : null;
    return p;
  }
  let page = $state(fromHash());
  const Current = $derived(PAGES.find((p) => p.id === page)?.comp ?? Home);
  $effect(() => {
    history.replaceState(history.state, '', '#' + page + (ui.rule ? `/app/rule/${encodeURIComponent(ui.rule)}` : ''));
    if (page !== 'home') ui.editing = false;
  });
  window.addEventListener('hashchange', () => (page = fromHash()));

  connect();
  $effect(() => { if (avr.settings?.accent) applyAccent(avr.settings.accent); });

  const st = $derived(avr.state);
  const on = $derived(st?.zoneMain === true);
  // Compact volume in the top bar (Setup › App & Info), except on Home while the Volume panel is there.
  // Shows/hides it smoothly: sideways in the header row, or as its own row on narrow screens.
  // The 14px space before it is animated too, so nothing jumps at the start or end: in the row it's the
  // flex gap (cancelled by a negative margin); on its own row it's a top margin (narrow screens).
  function reveal(node) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return { duration: 0 };
    const row = getComputedStyle(node).flexBasis === '100%';
    const size = row ? node.offsetHeight : node.offsetWidth;
    return {
      duration: 240, easing: cubicOut,
      css: (t) => `overflow: clip; opacity: ${t}; ` +
        (row ? `height: ${t * size}px; margin-top: ${t * 14}px;` : `width: ${t * size}px; margin-left: ${-(1 - t) * 14}px;`),
    };
  }
  const topVolume = $derived(avr.settings?.topVolume !== false && !(page === 'home' && homeIds().includes('volume')));
  const name = $derived(st?.model?.replace(/USA$|EUR$/, '') ?? 'AVR');
  $effect(() => { document.title = on ? `${st?.inputs?.[st.source]?.name ?? 'Home Theater'} · ${st?.volume ?? ''} dB` : 'Home Theater'; });

  const up = $derived(receiverUp());
  const link = $derived(
    !avr.online ? { cls: 'bad', text: 'Server offline' }
    : avr.conn.telnet ? { cls: 'good', text: 'Live' }
    : avr.conn.http ? { cls: 'warn', text: 'HTTP fallback' }
    : avr.conn.starting ? { cls: 'warn pulse', text: 'Receiver starting up' }
    : { cls: 'bad', text: 'Receiver unreachable' },
  );
  // While nothing answers, the values on screen are stale: say why, and panels show a placeholder (Panel.svelte).
  const waiting = $derived(
    up ? null
    : !avr.online ? { title: 'Can’t reach the Theater server', text: 'Reconnecting…' }
    : avr.conn.starting ? { title: 'The receiver is starting up', text: 'After a power cut this can take a few minutes. This page updates on its own.' }
    : { title: 'Can’t reach the receiver', text: 'Check that it’s plugged in and on the network.' },
  );

  // Keyboard shortcuts (ignored while typing)
  function onKey(e) {
    if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey) return;
    if (e.key === 'm') send(st?.mute ? 'MUOFF' : 'MUON');
    else if (e.key === '+' || e.key === '=') send('MVUP');
    else if (e.key === '-') send('MVDOWN');
    else if (/^[1-9]$/.test(e.key) && PAGES[Number(e.key) - 1]) page = PAGES[Number(e.key) - 1].id;
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <nav class="side">
    <div class="brand"><img src={accent.icon} alt="" width="30" height="30" /><span>Theater</span></div>
    {#each PAGES as p (p.id)}
      <button class="nav" class:active={page === p.id} onclick={() => (page = p.id)}>
        <Icon name={p.icon} /><span>{p.label}</span>
      </button>
    {/each}
  </nav>

  <div class="main">
    <header class="top">
      <div class="grow">
        <h1>Home Theater</h1>
        <div class="row small muted"><span class="dot {link.cls}"></span>{link.text} · {name}</div>
      </div>
      {#if st && topVolume && up}
        <div class="topvol" transition:reveal><VolumeMini locked={panelOption('volume', 'locked')} /></div>
      {/if}
      <button class="power" class:on={on && up} aria-label="Power" disabled={!st || !up}
        onclick={() => { send(on ? 'ZMOFF' : 'ZMON'); if (on && st?.zone2?.power) toast('Main zone off. Zone 2 is still on.'); }}>
        <Icon name="power" size={22} stroke={2.4} />
      </button>
    </header>

    <main>
      {#if !st}
        <div class="empty">Connecting to the receiver…</div>
      {:else}
        {#if waiting}
          <div class="card waiting" role="status">
            <span class="dot {avr.online && avr.conn.starting ? 'warn pulse' : 'bad'}"></span>
            <div><b>{waiting.title}</b><p class="muted small">{waiting.text}</p></div>
          </div>
        {/if}
        <!-- Remounted when the receiver comes back, so setup-backed panels read their pages again. -->
        {#key `${page}:${up}`}<Current section={page} />{/key}
      {/if}
    </main>
  </div>

  <nav class="tabs">
    {#each PAGES as p (p.id)}
      <button class:active={page === p.id} onclick={() => (page = p.id)}>
        <Icon name={p.icon} size={22} /><span>{p.label}</span>
      </button>
    {/each}
  </nav>
</div>

<!-- Messages at the bottom, over everything but the idle dimmer (the automation editor too): a toast above the
     bubble of a running rule. -->
<div class="notices">
  {#if avr.toast}
    <div class="toast {avr.toast.kind}" role="status">{avr.toast.text}</div>
  {/if}
  <RunBubble />
</div>

<IdleDimmer />
<PresetConfirm />
{#if ui.rule && st}
  <!-- The automation editor is loaded only when it's opened. -->
  {#await import('./lib/automation/Editor.svelte') then { default: Editor }}<Editor id={ui.rule} />{/await}
{/if}

<style>
  .shell { display: flex; min-height: 100dvh; }
  .side {
    display: none; flex-direction: column; gap: 4px; width: 210px; flex: none; padding: 22px 14px;
    border-right: 1px solid var(--line); background: var(--bg-2); position: sticky; top: 0; height: 100dvh;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; padding: 0 10px 22px; }
  .nav {
    display: flex; align-items: center; gap: 12px; padding: 11px 12px; border-radius: 12px; border: 0;
    background: none; cursor: pointer; color: var(--muted); text-align: left; font-weight: 550;
  }
  .nav:hover { background: var(--card); color: var(--text); }
  .nav.active { background: var(--card); color: var(--accent); box-shadow: var(--shadow); }

  .main { flex: 1; min-width: 0; padding: env(safe-area-inset-top) 0 calc(78px + env(safe-area-inset-bottom)); }
  .top {
    display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 18px 18px 10px; max-width: 1180px; margin: 0 auto;
  }
  /* Narrow screens: the volume control gets its own full-width row under the title and power button */
  @media (max-width: 640px) {
    .top { row-gap: 0; } /* the volume row brings its own space (margin), so it can animate in */
    .topvol { order: 3; flex-basis: 100%; margin-top: 14px; }
    .topvol :global(.mini) { flex: 1; }
    .topvol :global(.track) { flex: 1; width: auto; }
  }
  .top h1 { font-size: 24px; }
  main { padding: 8px 16px 24px; max-width: 1180px; margin: 0 auto; }

  .power {
    width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--line); background: var(--card);
    color: var(--faint); cursor: pointer; display: grid; place-items: center; transition: all 0.2s;
  }
  .power.on { color: var(--good); border-color: color-mix(in srgb, var(--good) 50%, var(--line)); box-shadow: 0 0 18px -4px var(--good); }
  .power:active { transform: scale(0.94); }
  .power:disabled { opacity: 0.45; cursor: default; }

  .waiting { display: flex; align-items: center; gap: 14px; margin-bottom: 16px; }
  .waiting p { margin: 2px 0 0; }
  .waiting .dot { flex: none; }
  :global(.dot.pulse) { animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: 0.3; } }
  @media (prefers-reduced-motion: reduce) { :global(.dot.pulse) { animation: none; } }

  .tabs {
    position: fixed; bottom: 0; left: 0; right: 0; display: flex; z-index: 10;
    background: color-mix(in srgb, var(--bg-2) 88%, transparent); backdrop-filter: blur(16px);
    border-top: 1px solid var(--line); padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  }
  .tabs button {
    flex: 1; border: 0; background: none; display: flex; flex-direction: column; align-items: center; gap: 3px;
    color: var(--faint); font-size: 10.5px; padding: 6px 0; cursor: pointer; font-weight: 550;
  }
  .tabs button.active { color: var(--accent); }

  @media (min-width: 900px) {
    .side { display: flex; }
    .tabs { display: none; }
    .main { padding-bottom: 20px; }
    .top { padding: 26px 28px 12px; }
    main { padding: 8px 28px 32px; }
  }

  .notices {
    position: fixed; left: 16px; right: 16px; bottom: calc(92px + env(safe-area-inset-bottom)); z-index: 60;
    display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none;
  }
  .notices > :global(*) { pointer-events: auto; max-width: 100%; }
  .toast {
    background: var(--card-2); border: 1px solid var(--line); padding: 10px 16px; border-radius: 12px;
    box-shadow: var(--shadow); animation: pop 0.2s;
  }
  .toast.error { border-color: var(--bad); color: var(--bad); }
  @keyframes pop { from { opacity: 0; transform: translateY(8px); } }
</style>
