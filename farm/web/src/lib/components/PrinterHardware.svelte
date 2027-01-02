<script>
  // The nozzles fitted in a printer and how long it has printed, in the printer's settings window. Each is saved on
  // its own, at once: they are the engine's records, not switches of this window.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { VOLUMES, MATERIALS, nozzleName, sizesWith } from '#lib/nozzles.js';

  let { printerId } = $props();
  let nozzles = $state([]);
  let hours = $state(null);
  let was = $state(null);
  let busy = $state('');
  let msg = $state(null);

  const put = (r) => { nozzles = r?.nozzles || []; };
  onMount(async () => {
    const [n, m] = await Promise.allSettled([api.printerNozzles(printerId), api.maintenancePrinter(printerId)]);
    if (n.status === 'fulfilled') put(n.value);
    if (m.status === 'fulfilled' && m.value?.total_print_hours != null) { hours = Math.round(m.value.total_print_hours); was = hours; }
  });
  async function run(key, act, text) {
    busy = key; msg = null;
    try { await act(); msg = { ok: true, text }; } catch (e) { msg = { ok: false, text: e?.message || 'Could not save.' }; }
    finally { busy = ''; }
  }
  const change = (n, over) => run('n' + n.extruder_index, async () => put(await api.setPrinterNozzle(printerId, n.extruder_index,
    { diameter_mm: n.diameter_mm, nozzle_type: n.nozzle_type, volume_type: n.volume_type, ...over })), `${nozzleName(n, nozzles.length)} saved.`);
  const reported = (n) => run('n' + n.extruder_index, async () => put(await api.clearPrinterNozzle(printerId, n.extruder_index)), `${nozzleName(n, nozzles.length)} follows the printer again.`);
  const saveHours = () => run('h', async () => { await api.setPrinterHours(printerId, Number(hours)); was = Number(hours); }, 'Print hours saved.');
</script>

{#if nozzles.length}
  <section data-testid="nozzles">
    <h4>Nozzles fitted</h4>
    {#each nozzles as n (n.extruder_index)}
      <div class="nz" role="group" aria-label={nozzleName(n, nozzles.length)}>
        <b>{nozzleName(n, nozzles.length)}</b>
        <select class="input" aria-label="Size" value={String(n.diameter_mm)} disabled={!!busy} onchange={(e) => change(n, { diameter_mm: Number(e.currentTarget.value) })}>
          {#each sizesWith(n.diameter_mm) as d (d)}<option value={String(d)}>{d} mm</option>{/each}</select>
        <select class="input" aria-label="Material" value={n.nozzle_type} disabled={!!busy} onchange={(e) => change(n, { nozzle_type: e.currentTarget.value })}>
          {#each MATERIALS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
        <select class="input" aria-label="Flow" value={n.volume_type} disabled={!!busy} onchange={(e) => change(n, { volume_type: e.currentTarget.value })}>
          {#each VOLUMES as v (v)}<option value={v}>{v}</option>{/each}</select>
        <span class="muted tiny">{n.source === 'manual' ? 'Set here.' : n.source === 'mqtt' ? 'Reported by the printer.' : 'Not known yet, this is the usual one.'}
          {#if n.source === 'manual'}<button type="button" class="link" disabled={!!busy} onclick={() => reported(n)}>Follow the printer instead</button>{/if}</span>
      </div>
    {/each}
    <span class="muted tiny">The queue checks a job's nozzle against these, so a change here can let a job start or hold it back.</span>
  </section>
{/if}
{#if hours != null}
  <section>
    <h4>Print hours</h4>
    <div class="hr"><label class="sr-only" for="ph">Hours this printer has printed in all</label>
      <input id="ph" class="input" type="number" min="0" step="1" bind:value={hours} />
      <button type="button" class="btn btn-sm" disabled={!!busy || hours === '' || hours == null || Number(hours) < 0 || Number(hours) === was} onclick={saveHours}>Set hours</button></div>
    <span class="muted tiny">All the hours it has printed, also before it joined the farm. Maintenance is counted from this.</span>
  </section>
{/if}
{#if msg}<p class={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</p>{/if}

<style>
  h4 { margin: 0 0 0.7rem; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ophq-muted); }
  .nz { display: grid; grid-template-columns: 1fr 1.4fr 1.2fr; gap: 6px; margin-bottom: 12px; }
  .nz b, .nz > span { grid-column: 1 / -1; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .tiny { font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .hr { display: flex; gap: 8px; margin-bottom: 6px; }
  .hr input { width: 130px; }
  .link { border: 0; background: none; color: var(--ah-accent-text, var(--ah-accent)); padding: 0; font: inherit; cursor: pointer; text-decoration: underline; }
  .ok { color: var(--ah-chip-ok-text); margin: 0; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .err { color: var(--ah-chip-bad-text); margin: 0; font-size: calc(14px * var(--ophq-text-scale, 1)); }
</style>
