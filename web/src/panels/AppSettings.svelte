<script>
  import { avr, api, toast } from '../lib/avr.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import Panel from '../lib/Panel.svelte';
  import Seg from '../lib/Seg.svelte';
  import Slider from '../lib/Slider.svelte';
  import { idle, setIdle, preview } from '../lib/idle.svelte.js';
  import { ACCENTS, accent, applyAccent } from '../lib/accent.svelte.js';

  async function saveSettings(patch) {
    try { await api('/api/settings', { method: 'POST', body: patch }); toast('Saved'); }
    catch (e) { toast(e.message, 'error'); }
  }
</script>

<Panel id="app-settings" title="This app" offline>
      <div class="setting stack">
        <Slider label="Volume safety cap" min={-40} max={10} step={1} value={avr.settings.volumeCapDb}
          format={(v) => (v > 0 ? '+' : '') + v + ' dB'} onchange={(v) => saveSettings({ volumeCapDb: v })} />
        <div class="hint">Main and Zone 2 never go above this. Now: <strong>{avr.cap} dB</strong>.</div>
      </div>
      <div class="setting stack">
        <div class="label">Volume button step</div>
        <Seg value={avr.settings.volumeStep} onchange={(v) => saveSettings({ volumeStep: v })}
          options={[{ value: 0.5, label: '0.5 dB' }, { value: 1, label: '1 dB' }, { value: 2, label: '2 dB' }]} />
      </div>
      {#if avr.settings.volumeStep > 0.5}
        <div class="setting">
          <div>
            <div class="label">Snap every change to {avr.settings.volumeStep} dB</div>
            <div class="hint">Also changes from the remote or the receiver.</div>
          </div>
          <button class="switch" class:on={avr.settings.volumeSnap === true} aria-label="Snap every volume change to the step"
            onclick={() => saveSettings({ volumeSnap: avr.settings.volumeSnap !== true })}></button>
        </div>
      {/if}
      <div class="setting">
        <div class="label">Accent color</div>
        <div class="swatches" role="radiogroup" aria-label="Accent color">
          {#each ACCENTS as a (a.value)}
            {@const on = accent.value === a.value}
            <button class="swatch" class:on role="radio" aria-checked={on} aria-label={a.label} title={a.label}
              style="--sw: {a.swatch}" onclick={() => { applyAccent(a.value); saveSettings({ accent: a.value }); }}></button>
          {/each}
        </div>
      </div>
      <div class="setting">
        <div>
          <div class="label">Volume in the top bar</div>
          <div class="hint">Hidden on Home while the Volume panel is there.</div>
        </div>
        <button class="switch" class:on={avr.settings.topVolume !== false} aria-label="Volume in the top bar"
          onclick={() => saveSettings({ topVolume: avr.settings.topVolume === false })}></button>
      </div>
      <div class="setting stack">
        <div class="label">Dim the screen when idle</div>
        <Seg value={idle.minutes} onchange={(v) => setIdle({ minutes: v })}
          options={[{ value: 0, label: 'Never' }, { value: 1, label: '1 min' }, { value: 5, label: '5 min' },
            { value: 15, label: '15 min' }, { value: 30, label: '30 min' }]} />
        {#if idle.minutes > 0}
          <Seg value={idle.level} repeat onchange={(v) => { setIdle({ level: v }); preview(); }}
            options={[{ value: 'dim', label: 'Dim' }, { value: 'dark', label: 'Darker' }, { value: 'black', label: 'Black' }]} />
        {/if}
        <div class="hint">This device only. The first tap or key press just wakes the screen.</div>
      </div>
      <div class="setting stack">
        <div class="label">Keyboard shortcuts</div>
        <div class="hint"><span class="mono">+ / −</span> volume · <span class="mono">m</span> mute · <span class="mono">1–7</span> switch page ·
          arrow keys on the volume dial</div>
      </div>
</Panel>

<style>
  .hint { font-size: 12.5px; color: var(--muted); }
  .swatches { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; }
  .swatch { width: 24px; height: 24px; padding: 0; border-radius: 50%; cursor: pointer; background: var(--sw);
    border: 2px solid var(--card); box-shadow: 0 0 0 1px var(--line); }
  .swatch.on { box-shadow: 0 0 0 2px var(--text), 0 0 8px var(--sw); }
</style>
