<script>
  // Print a job on another printer: every other printer, and whether it can take the file or why not.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PlateQuestion from '#lib/components/PlateQuestion.svelte';
  import { clearPlate } from '#lib/plateChecks.js';
  import { checkBody, elsewhere, notClear, requeueBody } from '#lib/requeue.js';

  /** job is the engine's queue item; from the copy of its file to print (requeue.js, copyToPrint); printers [{id, name, kind}];
   *  fromHub: the farm runs inside the hub, which can slice again; platesOf(job, printerId) the plates to ask about. */
  let { job, from, printers = [], fromHub = false, platesOf = (q, id) => notClear(q, printers, api.printerStatus, id), onclose = () => {}, onsent = () => {} } = $props();
  let rows = $state(null), err = $state(''), busy = $state(null);
  let asked = $state(null);       // { p, plates }: the printer picked, whose plate is not marked clear
  let slice = $state(null);       // the hub's answer: { can, why }

  onMount(async () => {
    try { rows = elsewhere(job, (await api.queueCheck(checkBody(job, from)))?.printers, printers); }
    catch (e) { err = e.message || 'The printers could not be checked. Try again.'; rows = []; }
    if (!fromHub || !rows.some((r) => r.reslice)) return;
    try {
      const r = await fetch(`/api/farm/jobs/${job.id}/filament?all_printers=true`, { credentials: 'include', headers: { accept: 'application/json' } });
      const d = r.ok ? await r.json() : null;
      slice = { can: !!d?.can_reslice };
    } catch { slice = { can: false }; }
  });

  async function send(p) {
    busy = p.id; err = '';
    const plates = await platesOf(job, p.id);
    busy = null;
    if (plates.length) asked = { p, plates }; else await queue(p);
  }
  async function answered(what) {
    const { p, plates } = asked;
    if (what === 'clear') for (const x of plates) await clearPlate(x.name, () => api.clearPlate(x.id));
    await queue(p, what === 'hold');
    if (err) throw new Error(err);
  }

  async function queue(p, held = false) {
    busy = p.id; err = '';
    try {
      if (p.reslice) {
        // It waits in the queue, held, while its filaments are picked for the other printer and the hub slices it again.
        const made = await api.queueAdd(requeueBody(job, null, true, from));
        location.assign(`/farm/jobs/${made.id}/filament?printer=${p.id}`);
        return;
      }
      await api.queueAdd(requeueBody(job, p.id, held, from));
      onsent(p, held);
    } catch (e) { err = e.message || 'It could not be queued. Try again.'; busy = null; }
  }
</script>

<ModalShell title="Print it on another printer" subtitle={job.library_file_name || job.archive_name || ''} width="560px" busy={busy != null} {onclose}>
  {#if asked}<PlateQuestion plates={asked.plates} hold={!asked.p.reslice} onpick={answered} />
  {:else if rows === null}<p class="muted">Checking your printers</p>
  {:else if !rows.length && !err}<p class="muted">There is no other printer.</p>
  {:else}
    <ul>
      {#each rows as p (p.id)}
        <li>
          <span class="t"><b>{p.name}</b>
            <span class="w">{p.ok ? (p.waits ? `It can print this, once it is ready (${p.waits}).` : 'It can print this now.') : p.why}
              {#if p.reslice && slice}{slice.can ? 'The hub can slice it again.' : `Open the project, pick ${p.name}, slice it and send it.`}{/if}</span></span>
          {#if p.ok}<button class="btn btn-primary btn-sm" disabled={busy != null} onclick={() => send(p)}>{busy === p.id ? 'Queuing' : 'Send here'}</button>
          {:else if p.reslice && slice?.can}<button class="btn btn-sm" disabled={busy != null} onclick={() => send(p)}>{busy === p.id ? 'One moment' : 'Slice it again'}</button>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if err && !asked}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 1rem; padding: 0.65rem 0; border-bottom: 1px solid var(--ah-row-line); }
  li:last-child { border-bottom: 0; }
  .t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.15rem; }
  .w { font-size: 0.85rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
