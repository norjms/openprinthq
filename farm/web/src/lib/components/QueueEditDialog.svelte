<script>
  // Change a waiting job: where it prints, when, how carefully its filament must match, and a note for the people at the
  // printers. A held job can be saved and released in one go.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { PRIORITIES, priorityText } from '#lib/queueTable.js';

  /** job is the engine's queue item; printers [{id, name, model}]; levels [[value, label]] of filament matching, farmLevel the
   *  farm's own. onsave(changes, printerId | undefined, release): the page saves, and throws what went wrong. */
  let { job, printers = [], levels = [], farmLevel = null, onclose = () => {}, onsave = async () => {} } = $props();
  // svelte-ignore state_referenced_locally
  const was = { printer: job.printer_id ?? '', priority: job.priority ?? 50, retries: job.max_retries || 0, level: job.match_level || '', note: job.note || '', off: !!job.auto_off_after };
  let f = $state({ ...was });
  let busy = $state(''), err = $state('');
  const pinned = $derived(!(job.variants || []).length);
  const anyText = $derived(job.target_group_name ? `Any printer in ${job.target_group_name}` : job.target_model ? `Any ${job.target_model}` : 'Any printer that fits');
  const farmText = $derived((levels.find(([v]) => v === farmLevel) || [])[1]);

  async function save(release) {
    busy = release ? 'release' : 'save'; err = '';
    const c = {};
    if (f.priority !== was.priority) c.priority = f.priority;
    if (f.retries !== was.retries) c.max_retries = f.retries;
    if (f.level !== was.level) c.match_level = f.level || null;
    if (f.note.trim() !== was.note) c.note = f.note.trim();
    if (f.off !== was.off) c.auto_off_after = f.off;
    try { await onsave(c, f.printer === was.printer ? undefined : f.printer === '' ? null : f.printer, release); }
    catch (e) { err = e.message || 'It could not be saved. Try again.'; }
    finally { busy = ''; }
  }
</script>

<ModalShell title={job.manual_start ? 'Edit held job' : 'Edit waiting job'} subtitle={job.library_file_name || job.archive_name || ''} width="560px" busy={!!busy} {onclose}>
  <div class="two">
    <div class="field"><label for="qe-printer">Printer</label>
      <select id="qe-printer" bind:value={f.printer} disabled={!pinned}>
        <option value="">{anyText}</option>
        {#each printers as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
      {#if !pinned}<span class="hint">This job has a file for more than one printer model, so the farm picks the printer.</span>{/if}
    </div>
    <div class="field"><label for="qe-priority">Priority</label>
      <select id="qe-priority" bind:value={f.priority}>
        {#each PRIORITIES as [v, l]}<option value={v}>{l}</option>{/each}
        {#if !PRIORITIES.some(([v]) => v === was.priority)}<option value={was.priority}>{priorityText(was.priority)}</option>{/if}
      </select>
    </div>
    <div class="field"><label for="qe-level">Loaded filament must match</label>
      <select id="qe-level" bind:value={f.level}>
        <option value="">As the farm is set{farmText ? ` (${farmText.toLowerCase()})` : ''}</option>
        {#each levels as [v, l]}<option value={v}>{l}</option>{/each}
      </select>
    </div>
    <div class="field"><label for="qe-retries">If the print fails</label>
      <select id="qe-retries" bind:value={f.retries}>
        <option value={0}>Don't try again</option>
        {#each [1, 2, 3, 5, 10] as n}<option value={n}>Try again {n === 1 ? 'once' : `up to ${n} times`}</option>{/each}
        {#if ![0, 1, 2, 3, 5, 10].includes(was.retries)}<option value={was.retries}>Try again up to {was.retries} times</option>{/if}
      </select>
      {#if job.retry_count}<span class="hint">This is try {job.retry_count + 1}.</span>{/if}
    </div>
  </div>
  <div class="field"><label for="qe-note">Note for the people at the printers</label>
    <textarea id="qe-note" rows="3" maxlength="1000" bind:value={f.note} placeholder="For example: use the smooth plate"></textarea>
  </div>
  <label class="check"><input type="checkbox" bind:checked={f.off} /> Switch the printer off after this print</label>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}
    <button class="btn btn-ghost" onclick={onclose} disabled={!!busy}>Cancel</button>
    <button class="btn" class:btn-primary={!job.manual_start} onclick={() => save(false)} disabled={!!busy}>{busy === 'save' ? 'Saving' : 'Save'}</button>
    {#if job.manual_start}<button class="btn btn-primary" onclick={() => save(true)} disabled={!!busy}>{busy === 'release' ? 'Releasing' : 'Save and release'}</button>{/if}
  {/snippet}
</ModalShell>

<style>
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 1rem; }
  .hint { display: block; margin-top: 0.3rem; font-size: 0.8rem; color: var(--ophq-text-2); }
  .check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.8rem 0 0; }
  @media (max-width: 560px) { .two { grid-template-columns: 1fr; } }
</style>
