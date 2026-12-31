<script>
  // Spools from a CSV file: read here, shown first, then added. Rows that can't be used say why and are left out.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { fromCsv } from '#lib/spools.js';
  let { onclose = () => {}, ondone = async () => {} } = $props();
  let file = $state(''), read = $state(null), at = $state(null), failed = $state([]);
  const good = $derived((read?.rows || []).filter((r) => !r.error));
  const bad = $derived((read?.rows || []).filter((r) => r.error));
  async function open(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    file = f.name; failed = [];
    read = f.size > 5e6 ? { rows: [], error: 'The file is larger than 5 MB.' } : fromCsv(await f.text());
  }
  async function add() {
    failed = [];
    let undried = 0;
    for (at = 0; at < good.length; at++) { try { const s = await api.addSpool(good[at].spool); if (good[at].dried && s?.id) await api.updateSpool(s.id, { last_dried_at: good[at].dried }).catch(() => { undried++; }); } catch (e) { failed.push({ ...good[at], error: e.message || 'not added' }); } }
    const n = good.length - failed.length;
    at = null;
    await ondone(`Added ${n} spool${n === 1 ? '' : 's'}.${undried ? ` The day ${undried === 1 ? 'one was' : `${undried} were`} dried could not be saved.` : ''}`, false, failed.length > 0);
    if (failed.length) read = { error: null, rows: failed };
  }
</script>

<ModalShell title="Add spools from a CSV file" width="640px" busy={at !== null} {onclose}>
  <p class="muted">The first line names the columns. Only <b>material</b> is needed; brand, subtype, color_name, rgba, label_weight, remaining, cost_per_kg, storage_location, last_dried_at and note are read too. A file from Export has them all. Every line becomes a new spool.</p>
  <p class="muted">Your spools on 3D Filament Profiles come over too: on that site open My Spools, press Export, then Export My Spools (CSV), and choose the file here. A spool counts as 1 kg when new, and prices are taken in the farm's own currency.</p>
  <input type="file" accept=".csv,text/csv" onchange={open} aria-label="CSV file" disabled={at !== null} />
  {#if read?.error}<p class="err" role="alert">{read.error}</p>
  {:else if read}
    <p><b>{good.length}</b> spool{good.length === 1 ? '' : 's'} to add from {file}{#if bad.length}, <b>{bad.length}</b> left out{/if}.</p>
    <div class="rows">
      {#each bad as r (r.line)}<div class="r bad"><span>Line {r.line}</span><span>{r.name}</span><span>{r.error}</span></div>{/each}
      {#each good.slice(0, 200) as r (r.line)}<div class="r"><span>Line {r.line}</span><span><i style="background:#{(r.spool.rgba || 'cccccc').slice(0, 6)}"></i>{r.name}</span><span>{(r.spool.label_weight ?? 1000) - (r.spool.weight_used || 0)} g left</span></div>{/each}
    </div>
  {/if}
  {#snippet footer()}
    <button class="btn btn-ghost" onclick={onclose} disabled={at !== null}>Close</button>
    <button class="btn btn-primary" onclick={add} disabled={!good.length || at !== null || failed.length > 0}>{at !== null ? `Adding ${at + 1} of ${good.length}` : `Add ${good.length || ''} spool${good.length === 1 ? '' : 's'}`}</button>
  {/snippet}
</ModalShell>

<style>
  .rows { max-height: 44vh; overflow-y: auto; border: 1px solid var(--ah-row-line); border-radius: var(--ah-radius-btn-sm); }
  .r { display: grid; grid-template-columns: 70px 1fr auto; gap: 0.8rem; padding: 0.4rem 0.7rem; font-size: 0.86rem; border-bottom: 1px solid var(--ah-row-line); }
  .r i { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-right: 0.4rem; vertical-align: -1px; border: 1px solid var(--ah-field-line); }
  .bad span:last-child, .err { color: var(--ophq-danger); }
</style>
