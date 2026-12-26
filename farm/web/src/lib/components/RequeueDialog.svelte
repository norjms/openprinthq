<script>
  // Send a failed job to another printer: every other printer, and whether it can take the file or why not.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import ModalShell from '$lib/components/ModalShell.svelte';
  import { checkBody, elsewhere, requeueBody } from '$lib/requeue.js';

  /** job is the engine's queue item; printers [{id, name, kind}]; fromHub: the farm runs inside the hub, which can slice again. */
  let { job, printers = [], fromHub = false, onclose = () => {}, onsent = () => {} } = $props();
  let rows = $state(null), err = $state(''), busy = $state(null);
  let slice = $state(null);       // the hub's answer: { can, why }

  onMount(async () => {
    try { rows = elsewhere(job, (await api.queueCheck(checkBody(job)))?.printers, printers); }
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
    try {
      if (p.reslice) {
        // It waits in the queue, held, while its filaments are picked for the other printer and the hub slices it again.
        const made = await api.queueAdd(requeueBody(job, null, true));
        location.assign(`/farm/jobs/${made.id}/filament?printer=${p.id}`);
        return;
      }
      await api.queueAdd(requeueBody(job, p.id));
      onsent(p);
    } catch (e) { err = e.message || 'It could not be queued. Try again.'; busy = null; }
  }
</script>

<ModalShell title="Send it to another printer" subtitle={job.library_file_name || job.archive_name || ''} width="560px" busy={busy != null} {onclose}>
  {#if rows === null}<p class="muted">Checking your printers</p>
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
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 1rem; padding: 0.65rem 0; border-bottom: 1px solid var(--ah-row-line); }
  li:last-child { border-bottom: 0; }
  .t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.15rem; }
  .w { font-size: 0.85rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
