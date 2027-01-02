<script>
  // OpenPrintHQ Farm, Obico AI print-failure (spaghetti) detection config.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let cfg = $state({ obico_enabled: false, obico_ml_url: '', obico_sensitivity: 'medium', obico_action: 'notify', obico_poll_interval: 10, obico_enabled_printers: '', bambuddy_internal_url: '' });
  let hasToken = $state(false), token = $state('');          // only what is typed now: a saved one is never shown
  let printers = $state([]);
  let status = $state(null);
  let busy = $state(false);
  let testing = $state(false);
  let msg = $state(null);

  onMount(async () => {
    try {
      const s = await api.engineSettings().catch(() => null);
      hasToken = !!s?.obico_ml_token;
      if (s) for (const k of Object.keys(cfg)) if (s[k] !== undefined && s[k] !== null) cfg[k] = s[k];
      const pl = await api.printers().catch(() => []);
      printers = (Array.isArray(pl) ? pl : (pl?.printers || pl?.items || [])).map((p) => ({ id: p.id ?? p.printer_id, name: p.name || ('Printer ' + p.id) }));
      status = await api.obicoStatus().catch(() => null);
    } catch { /* no instance */ }
  });

  // The engine keeps the list as JSON. Empty is every printer.
  const enabledSet = $derived.by(() => {
    try { const v = JSON.parse(cfg.obico_enabled_printers || 'null'); return new Set(Array.isArray(v) ? v : printers.map((p) => p.id)); } catch { return new Set(printers.map((p) => p.id)); }
  });
  function togglePrinter(id) {
    const set = new Set(enabledSet);
    if (set.has(id)) set.delete(id); else set.add(id);
    cfg.obico_enabled_printers = set.size === printers.length ? '' : JSON.stringify([...set]);
  }
  async function save() {
    busy = true; msg = null;
    try {
      await api.updateEngineSettings({
        obico_enabled: cfg.obico_enabled, obico_ml_url: cfg.obico_ml_url.trim(), bambuddy_internal_url: cfg.bambuddy_internal_url.trim(),
        ...(token ? { obico_ml_token: token } : {}),
        obico_sensitivity: cfg.obico_sensitivity, obico_action: cfg.obico_action,
        obico_poll_interval: Math.min(120, Math.max(5, Number(cfg.obico_poll_interval) || 10)),
        obico_enabled_printers: cfg.obico_enabled_printers
      });
      hasToken ||= !!token; token = '';
      status = await api.obicoStatus().catch(() => status);
      msg = { kind: 'ok', text: 'Saved.' };
    } catch (e) { msg = { kind: 'err', text: e.message || 'could not save' }; }
    finally { busy = false; }
  }
  async function test() {
    testing = true; msg = null;
    try { const r = await api.obicoTest({ url: cfg.obico_ml_url.trim(), ...(token || !hasToken ? { token } : {}) }); msg = r?.ok ? { kind: 'ok', text: 'The server answers.' } : { kind: 'err', text: `The server does not answer as it should: ${r?.error || r?.body || 'no reason given'}` }; }
    catch (e) { msg = { kind: 'err', text: e.message || 'test failed' }; }
    finally { testing = false; }
  }
</script>

<div class="ah-glass ah-card obico">
  <div class="oh">
    <h2 class="ah-card-title">Watch prints for failures (Obico)</h2>
    <span class="chip warn untried" title="Nobody has run it with a real Obico server so far">Not tested yet</span>
    {#if status}<span class="chip {status.is_running && cfg.obico_enabled ? 'ok' : ''}">{cfg.obico_enabled ? (status.is_running ? 'Watching' : 'Idle') : 'Off'}</span>{/if}
  </div>
  <p class="ah-muted">Looks at the camera's picture for a print that came loose or turned into spaghetti, and can pause it or send an alert. It needs an <a href="https://github.com/TheSpaghettiDetective/obico-server" target="_blank" rel="noopener">Obico</a> ML server of your own. Run it on the computer this hub runs on, in the hub's own Docker network: it fetches each picture from the print engine, which can't be reached from anywhere else.</p>
  <p class="ah-muted">Nobody has run this with a real Obico server yet. Start with <b>Notify only</b>, and don't rely on it to stop a bad print.</p>

  <label class="opt"><input type="checkbox" bind:checked={cfg.obico_enabled} /><span>Watch prints for failures</span></label>

  <div class="grid2">
    <div class="fld"><label for="ml">ML server URL</label><input id="ml" class="input" bind:value={cfg.obico_ml_url} placeholder="http://detector:3333" /></div>
    <div class="fld"><label for="mt">Its token, if it asks for one</label><input id="mt" class="input" type="password" autocomplete="off" bind:value={token} placeholder={hasToken ? 'One is saved' : ''} /></div>
    <div class="fld"><label for="mi">The print engine's address, as that server reaches it</label><input id="mi" class="input" bind:value={cfg.bambuddy_internal_url} placeholder="http://print-engine:8000" /></div>
    <div class="fld"><label for="sn">Sensitivity</label>
      <select id="sn" class="input" bind:value={cfg.obico_sensitivity}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
    </div>
    <div class="fld"><label for="ac">On detection</label>
      <select id="ac" class="input" bind:value={cfg.obico_action}><option value="notify">Notify only</option><option value="pause">Pause the print</option></select>
    </div>
    <div class="fld"><label for="pi">Look every (seconds)</label><input id="pi" class="input" type="number" min="5" max="120" bind:value={cfg.obico_poll_interval} /></div>
  </div>

  {#if printers.length}
    <span class="evh">Printers to watch</span>
    <div class="prs">
      {#each printers as p (p.id)}
        <label class="pr"><input type="checkbox" checked={enabledSet.has(String(p.id))} onchange={() => togglePrinter(p.id)} /><span>{p.name}</span></label>
      {/each}
    </div>
  {/if}

  <div class="flex gap acts">
    <button class="btn btn-primary btn-sm" onclick={save} disabled={busy}>{busy ? 'Saving' : 'Save'}</button>
    <button class="btn btn-ghost btn-sm" onclick={test} disabled={testing || !cfg.obico_ml_url}>{testing ? 'Testing' : 'Test connection'}</button>
  </div>
  {#if cfg.obico_enabled && status?.last_error}<p class="err" data-testid="obico-error">Prints are not being watched: {status.last_error}</p>{/if}
  {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
</div>

<style>
  .oh { display: flex; align-items: center; justify-content: space-between; }
  .untried { margin-left: auto; margin-right: 7px; }
  .opt { display: flex; align-items: center; gap: 7px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); margin-bottom: 12.5px; }
  .opt input, .pr input { width: auto; accent-color: var(--ophq-primary); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; }
  .fld { display: flex; flex-direction: column; gap: 4px; }
  .fld label { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .evh { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin: 12.5px 0 5.5px; }
  .prs { display: flex; flex-wrap: wrap; gap: 11px; }
  .pr { display: flex; align-items: center; gap: 5.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .acts { margin-top: 14px; }
  .ok-msg { color: var(--ophq-success); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  @media (max-width: 700px) { .grid2 { grid-template-columns: 1fr; } }
</style>
