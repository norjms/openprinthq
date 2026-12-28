<script>
  // Which objects of a job are printed: for one that waits, or for a finished one that is printed again in part.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { leftOut, startsPicked } from '#lib/jobObjects.js';

  /** job is the engine's queue item. again: it ended, and only the picked objects are printed once more; without it the
   *  choice is saved on the waiting job. */
  let { job, again = false, onclose = () => {}, ondone = () => {}, onagain = () => {} } = $props();
  let got = $state(null), err = $state(''), busy = $state(false);
  let picked = $state([]);       // numbers of the objects to print

  onMount(async () => {
    try {
      got = await (again && job.archive_id ? api.archiveObjects(job.archive_id, job.plate_id) : api.queueObjects(job.id));
      picked = startsPicked(got.objects, again);
    } catch (e) { err = e.message || 'The objects could not be read. Try again.'; got = { objects: [] }; }
  });
  const toggle = (id) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const out = $derived(leftOut(got?.objects, picked));

  async function save() {
    busy = true; err = '';
    try {
      if (again) await onagain(out);
      else { await api.queueUpdate(job.id, { skip_objects: out }); ondone(out); }
    } catch (e) { err = e.message || 'It could not be saved. Try again.'; } finally { busy = false; }
  }
</script>

<ModalShell title={again ? 'Print only some of it again' : 'What to print'} subtitle={job.library_file_name || job.archive_name || ''} width="520px" {busy} {onclose}>
  {#if !got}<p class="muted">Reading the plate</p>
  {:else if !got.can_skip}
    {#if !err}<p class="muted">{got.objects.length === 1 ? 'There is only one object on this plate.' : "This file doesn't name its objects, so none can be left out. Turn on object labels in the slicer and slice it again."}</p>{/if}
  {:else}
    <p class="muted lead">{again ? 'Pick what to print again. What was skipped last time is picked already.' : 'Take the check off an object to leave it out.'}
      {got.kind === 'bambu' ? 'The first layer of an object that is left out still prints: the printer only stops after that.' : ''}</p>
    <ul>
      {#each got.objects as o (o.id)}
        <li><label><input type="checkbox" checked={picked.includes(o.id)} disabled={busy} onchange={() => toggle(o.id)} />
          <span class="nm">{o.name}</span>{#if again && o.skipped}<span class="chip">skipped last time</span>{/if}</label></li>
      {/each}
    </ul>
  {/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}
    <button class="btn btn-ghost btn-sm" onclick={() => onclose()}>Close</button>
    {#if got?.can_skip}
      <button data-needs="queue" class="btn btn-primary btn-sm" disabled={busy || !picked.length} onclick={save}>
        {again ? `Print ${picked.length} of ${got.objects.length} again` : out.length ? `Print ${picked.length} of ${got.objects.length}` : 'Print all of them'}</button>
    {/if}
  {/snippet}
</ModalShell>

<style>
  .lead { margin: 0 0 0.8rem; font-size: 0.88rem; }
  ul { list-style: none; margin: 0; padding: 0; max-height: 50vh; overflow: auto; }
  li { border-bottom: 1px solid var(--ah-row-line); }
  li:last-child { border-bottom: 0; }
  label { display: flex; align-items: center; gap: 0.6rem; padding: 0.5rem 0.2rem; cursor: pointer; }
  input { width: 16px; height: 16px; flex: none; }
  .nm { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.8rem 0 0; }
</style>
