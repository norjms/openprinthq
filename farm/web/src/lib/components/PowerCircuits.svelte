<script>
  // Settings, Printing: which printers hang on the same breaker, so that they don't heat up together.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { base as basePath } from '#lib/base.js';
  import { api } from '#lib/api.js';

  let rows = $state(null);       // [{ id, name, circuit }]
  let busy = $state(false);
  let msg = $state(null);
  const known = $derived([...new Set((rows || []).map((p) => p.circuit).filter(Boolean))]);

  onMount(async () => {
    try {
      const [pl, map] = await Promise.all([api.printers(), api.circuits()]);
      const arr = Array.isArray(pl) ? pl : (pl?.printers || pl?.items || []);
      rows = arr.map((p) => ({ id: p.id ?? p.printer_id, name: p.name || p.model || 'Printer ' + (p.id ?? ''), circuit: map[p.id ?? p.printer_id] || '' }));
    } catch (e) { msg = { kind: 'err', text: e.message || 'The circuits could not be read.' }; }
  });
  async function save() {
    busy = true; msg = null;
    try {
      await api.saveCircuits(Object.fromEntries(rows.map((p) => [p.id, (p.circuit || '').trim()])));
      msg = { kind: 'ok', text: 'Circuits saved.' };
    } catch (e) { msg = { kind: 'err', text: e.message || 'The circuits were not saved.' }; }
    finally { busy = false; }
  }
</script>

<section class="ah-glass ah-card" data-testid="power-circuits">
  <h2 class="ah-card-title">Power circuits</h2>
  <p class="ah-muted">Which printers are plugged into the same breaker. Jobs added to the <a href="{basePath}/app/queue">queue</a> as a batch then heat up one after the other within a circuit, and printers on different circuits heat up side by side. Leave it empty for a printer that shares no circuit.</p>
  {#if rows && !rows.length}
    <p class="ah-muted">No printers yet.</p>
  {:else if rows}
    <div class="list">
      {#each rows as p (p.id)}
        <label><span>{p.name}</span><input class="input" type="text" placeholder="Such as Circuit A" bind:value={p.circuit} list="circuit-suggest" /></label>
      {/each}
    </div>
    <datalist id="circuit-suggest">{#each known as c (c)}<option value={c}></option>{/each}</datalist>
    <div class="row"><button type="button" class="btn btn-primary btn-sm" onclick={save} disabled={busy}>{busy ? 'Saving' : 'Save circuits'}</button>
      {#if msg}<span class={msg.kind} role="status">{msg.text}</span>{/if}</div>
  {/if}
  {#if !rows && msg}<p class="err" role="alert">{msg.text}</p>{/if}
</section>

<style>
  .list { display: flex; flex-direction: column; gap: 8px; }
  .list label { display: flex; align-items: center; gap: 14px; }
  .list span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .list .input { width: 200px; max-width: 50%; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
