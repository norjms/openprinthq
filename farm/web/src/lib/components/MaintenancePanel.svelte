<script>
  // OpenPrintHQ Farm, per-printer maintenance (runtime-based reminders).
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import { maintStatus, leftText, everyText, hoursSourceText, hoursSourceTitle } from '#lib/maintenance.js';

  let { printerId } = $props();

  let ov = $state(null);
  let loading = $state(true);
  let busy = $state(null);
  let msg = $state(null);

  async function load() {
    loading = true;
    try { ov = await api.maintenancePrinter(printerId); } catch { ov = null; }
    finally { loading = false; }
  }
  $effect(() => { const _ = printerId; load(); });

  async function logDone(it) {
    busy = it.id; msg = null;
    try { await api.maintenancePerform(it.id, {}); msg = { kind: 'ok', text: `Logged: ${it.maintenance_type_name}.` }; await load(); }
    catch (e) { msg = { kind: 'err', text: e.message || 'could not log' }; }
    finally { busy = null; }
  }
  const items = $derived((ov?.maintenance_items || []).filter((i) => i.enabled !== false));
  // The panel only appears when something is due; then it lists what is due,
  // with the rest one click away. A task logged done leaves the list.
  const due = $derived(items.filter((i) => maintStatus(i) === 'due'));
  let showAll = $state(false);
  const shown = $derived(showAll ? items : due);
</script>

{#if !loading && ov && due.length > 0}
  <div class="card card-pad maint">
    <div class="mh">
      <h3>Maintenance</h3>
      <span class="muted tiny" title={hoursSourceTitle(ov)}>{(ov.total_print_hours ?? 0).toFixed(0)} print-hours · {hoursSourceText(ov)}{#if due.length > 0} · <span class="due-t">{due.length} due</span>{/if}</span>
    </div>
    {#if items.length > 0}
      <div class="mlist">
        {#each shown as it (it.id)}
          {@const s = maintStatus(it)}
          <div class="mrow {s}">
            <span class="mn">{it.maintenance_type_name}</span>
            <span class="mmeta mono">
              {#if s === 'due'}<span class="chip danger">due now</span>
              {:else if s === 'soon'}<span class="chip accent">{leftText(it)}</span>
              {:else}<span class="muted">{leftText(it)}</span>{/if}
              <span class="muted every">{everyText(it)}</span>
            </span>
            <button data-needs="control" class="btn btn-ghost btn-xs" onclick={() => logDone(it)} disabled={busy === it.id}>Log done</button>
          </div>
        {/each}
      </div>
      {#if items.length > due.length}
        <button class="btn btn-ghost btn-xs more" onclick={() => (showAll = !showAll)}>
          {showAll ? 'Only what is due' : `All ${items.length} tasks`}
        </button>
      {/if}
    {/if}
    {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
  </div>
{/if}

<style>
  .maint { margin-top: 1.2rem; }
  .mh { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; margin-bottom: 0.8rem; }
  .mh h3 { margin: 0; font-size: 1.05rem; }
  .mh .tiny { text-align: right; }
  .due-t { color: var(--ophq-danger); }
  .mlist { display: flex; flex-direction: column; gap: 0.4rem; }
  .mrow { display: grid; grid-template-columns: 1fr auto auto; gap: 1rem; align-items: center; padding: 0.5rem 0.7rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); }
  .mrow.due { border-color: rgba(230,103,103,0.3); }
  .mn { font-size: 0.9rem; }
  .mmeta { display: flex; align-items: center; gap: 0.7rem; font-size: 0.78rem; }
  .every { font-size: 0.72rem; }
  .small { font-size: 0.9rem; }
  .more { margin-top: 0.6rem; }
  .btn-xs { padding: 0.12rem 0.5rem; font-size: 0.72rem; }
  .ok-msg { color: var(--ophq-success); font-size: 0.88rem; margin: 0.7rem 0 0; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
