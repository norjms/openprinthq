<script>
  // A better version of a file: the waiting jobs that still have the old one get this one, whichever printer they wait for.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { jobsFor } from '#lib/fileTable.js';

  let { file, onclose = () => {}, ondone = () => {} } = $props();
  let jobs = $state(null), picked = $state([]), busy = $state(false), err = $state(''), failed = $state({});
  onMount(async () => {
    try { jobs = jobsFor(file, await api.queue()); picked = jobs.filter((x) => x.same).map((x) => x.q.id); }
    catch (e) { jobs = []; err = e.message || 'The print queue could not be read.'; }
  });
  const where = (q) => q.printer_name || (q.target_group_name ? `any printer in ${q.target_group_name}` : q.target_model ? `any ${q.target_model}` : 'any printer that fits');
  async function save() {
    busy = true; failed = {};
    let n = 0;
    for (const id of picked) {
      try { await api.queueUpdate(id, { library_file_id: file.id }); n++; }
      catch (e) { failed[id] = e.message || 'It could not be changed.'; }
    }
    busy = false;
    const left = Object.keys(failed).length;
    jobs = jobs.filter((x) => !picked.includes(x.q.id) || failed[x.q.id]); picked = picked.filter((id) => failed[id]);
    if (!left) ondone(`${n} waiting job${n === 1 ? '' : 's'} will print this file.`);
  }
</script>

<ModalShell title="Print this file instead" subtitle={file.name} width="600px" {busy} {onclose}>
  <p class="muted">These jobs are waiting with another file. The ones that look like an older version of this file are picked. Printer, place in the queue and notes stay; the filament is matched again.</p>
  {#if jobs === null}<p class="muted">Looking through the queue</p>
  {:else if !jobs.length && !err}<p>No other job is waiting.</p>
  {:else}
    <ul>{#each jobs as { q, same } (q.id)}
      <li><label><input type="checkbox" value={q.id} bind:group={picked} disabled={busy} />
        <span>{q.library_file_name || q.archive_name || 'Job ' + q.id}<small>{where(q)}{q.manual_start ? ', held' : ''}{same ? '' : ', another file'}</small>{#if failed[q.id]}<small class="err">{failed[q.id]}</small>{/if}</span></label></li>
    {/each}</ul>
  {/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}<button class="btn btn-ghost" onclick={onclose} disabled={busy}>Cancel</button><button class="btn btn-primary" onclick={save} disabled={busy || !picked.length}>{busy ? 'Changing' : picked.length > 1 ? `Change ${picked.length} jobs` : 'Change the job'}</button>{/snippet}
</ModalShell>

<style>
  ul { list-style: none; margin: 0.6rem 0; padding: 0; max-height: 46vh; overflow-y: auto; }
  li { border-bottom: 1px solid var(--ah-row-line); }
  label { display: flex; gap: 0.8rem; align-items: flex-start; padding: 0.6rem 0; cursor: pointer; overflow-wrap: anywhere; } input { width: auto; margin-top: 3px; }
  small { display: block; font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .err, small.err { color: var(--ophq-danger); }
</style>
