<script>
  // A job moved to a printer its file wasn't sliced for: pick the file that was. The two are kept together, so the next
  // time the farm takes the right one by itself.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { fmtWeight, madeFor } from '#lib/queueTable.js';

  /** job is the engine's queue item, printer {id, name, model}; onpick(fileId) moves it. fromHub: the hub can slice again. */
  let { job, printer, fromHub = false, onclose = () => {}, onpick = async () => {} } = $props();
  let files = $state(null), err = $state(''), busy = $state(null);
  const words = (s) => String(s || '').toLowerCase().replace(/\.(gcode|3mf)/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const mine = $derived(new Set(words(job.library_file_name)));
  const near = (f) => words(f.print_name || f.filename).filter((w) => mine.has(w)).length;

  onMount(async () => {
    try {
      const all = await api.files();
      files = (Array.isArray(all) ? all : all?.files || []).filter((f) => madeFor(f, printer.model)).sort((a, b) => near(b) - near(a) || String(b.created_at).localeCompare(String(a.created_at)));
    } catch (e) { err = e.message || 'The files could not be read.'; files = []; }
  });
  async function pick(f) {
    busy = f.id; err = '';
    try { await onpick(f.id); } catch (e) { err = e.message || 'It could not be moved.'; busy = null; }
  }
</script>

<ModalShell title={`Which file prints on ${printer.name}?`} subtitle={job.library_file_name || ''} width="560px" busy={busy != null} {onclose}>
  <p class="muted">This job was sliced for the {job.sliced_for_model || 'other printer'}. Pick the same job sliced for the {printer.model}. The farm keeps the two together and uses the right one from then on.</p>
  {#if files === null}<p class="muted">Looking through your files</p>
  {:else if !files.length}<p>There is no file sliced for the {printer.model} yet.</p>
  {:else}
    <ul>{#each files.slice(0, 40) as f (f.id)}
      <li><span class="n">{f.print_name || f.filename}<span class="w">{fmtWeight(f.filament_used_grams)}</span></span>
        <button class="btn btn-sm" onclick={() => pick(f)} disabled={busy != null}>{busy === f.id ? 'Moving' : 'Use this one'}</button></li>
    {/each}</ul>
  {/if}
  {#if fromHub}<p class="muted">{files?.length ? 'Or ' : ''}<a href="/farm/jobs/{job.id}/filament?printer={printer.id}" data-sveltekit-reload>{files?.length ? 'let' : 'Let'} the hub slice it for {printer.name}</a>.</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  ul { list-style: none; margin: 0.6rem 0; padding: 0; max-height: 46vh; overflow-y: auto; }
  li { display: flex; align-items: center; gap: 1rem; padding: 0.5rem 0; border-bottom: 1px solid var(--ah-row-line); }
  .n { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .w { margin-left: 0.6rem; font-size: 0.82rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); font-size: 0.88rem; }
</style>
