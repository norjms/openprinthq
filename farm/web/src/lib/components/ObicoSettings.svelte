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

<div class="card card-pad obico">
  <div class="oh">
    <span class="eyebrow">AI failure detection (Obico)</span>
    {#if status}<span class="chip {status.is_running && cfg.obico_enabled ? 'ok' : ''}">{cfg.obico_enabled ? (status.is_running ? 'active' : 'idle') : 'off'}</span>{/if}
  </div>
  <p class="muted">Watches the camera for spaghetti / detachment and can pause or alert. It needs an <a href="https://github.com/TheSpaghettiDetective/obico-server" target="_blank" rel="noopener">Obico</a> ML server of your own, one that can reach this farm's print engine: it fetches each picture from there.</p>

  <label class="opt"><input type="checkbox" bind:checked={cfg.obico_enabled} /><span>Enable AI failure detection</span></label>

  <div class="grid2">
    <div class="fld"><label for="ml">ML server URL</label><input id="ml" class="input" bind:value={cfg.obico_ml_url} placeholder="http://192.168.1.20:3333" /></div>
    <div class="fld"><label for="mt">Its token, if it asks for one</label><input id="mt" class="input" type="password" autocomplete="off" bind:value={token} placeholder={hasToken ? 'One is saved' : ''} /></div>
    <div class="fld"><label for="mi">The print engine's address, as that server reaches it</label><input id="mi" class="input" bind:value={cfg.bambuddy_internal_url} placeholder="http://192.168.1.20:8000" /></div>
    <div class="fld"><label for="sn">Sensitivity</label>
      <select id="sn" class="input" bind:value={cfg.obico_sensitivity}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
    </div>
    <div class="fld"><label for="ac">On detection</label>
      <select id="ac" class="input" bind:value={cfg.obico_action}><option value="notify">Notify only</option><option value="pause">Pause the print</option></select>
    </div>
    <div class="fld"><label for="pi">Poll interval (s)</label><input id="pi" class="input" type="number" min="5" max="120" bind:value={cfg.obico_poll_interval} /></div>
  </div>

  {#if printers.length}
    <span class="evh">Monitor printers</span>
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
  .obico { margin-top: 1.2rem; }
  .oh { display: flex; align-items: center; justify-content: space-between; }
  .obico > p { margin: 0.3rem 0 0.9rem; font-size: 0.9rem; max-width: 72ch; }
  .opt { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; color: var(--ophq-text-2); margin-bottom: 0.9rem; }
  .opt input, .pr input { width: auto; accent-color: var(--ophq-primary); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; }
  .fld { display: flex; flex-direction: column; gap: 0.3rem; }
  .fld label { font-size: 0.8rem; color: var(--ophq-text-2); }
  .evh { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin: 0.9rem 0 0.4rem; }
  .prs { display: flex; flex-wrap: wrap; gap: 0.8rem; }
  .pr { display: flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; color: var(--ophq-text-2); }
  .acts { margin-top: 1rem; }
  .ok-msg { color: var(--ophq-success); font-size: 0.88rem; margin: 0.7rem 0 0; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
  @media (max-width: 700px) { .grid2 { grid-template-columns: 1fr; } }
</style>
