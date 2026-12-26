<script>
  // Asked before a job is queued again for a printer whose plate is not marked clear, or won't be: it would start on top of
  // the last print.
  // SPDX-License-Identifier: AGPL-3.0-or-later

  /** plates [{ name, printing }] (requeue.js, notClear). hold: also offer to queue it without starting it.
   *  onpick('clear' | 'queue' | 'hold') does the work; what it throws is shown here. */
  let { plates = [], hold = true, onpick = async () => {} } = $props();
  let busy = $state(''), err = $state('');
  const one = $derived(plates.length === 1), names = $derived(plates.map((p) => p.name).join(', '));
  const printing = $derived(plates.some((p) => p.printing));
  async function pick(what) {
    busy = what; err = '';
    try { await onpick(what); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = ''; }
  }
</script>

{#snippet later(primary)}
  {#if hold}<button data-needs="queue" class="btn" class:btn-primary={primary} disabled={!!busy} onclick={() => pick('hold')}>{busy === 'hold' ? 'One moment' : 'Queue it, but hold it until I release it'}</button>{/if}
{/snippet}

{#if printing}
  <p class="q" data-testid="plate-question">{one ? `${names} still has a print to finish.` : `These still have a print to finish, or a plate that isn't marked clear: ${names}.`} This one would start right after it, on top of what is on the plate then.</p>
{:else}
  <p class="q" data-testid="plate-question">{one ? `${names}'s plate isn't marked clear.` : `These plates aren't marked clear: ${names}.`} The last print may still be on it, and this one would start on top.</p>
{/if}
<div class="steps">
  {#if printing}
    {@render later(true)}
    <button data-needs="queue" class="btn" disabled={!!busy} onclick={() => pick('queue')}>{busy === 'queue' ? 'One moment' : 'Queue it, the plate will be clear in time'}</button>
  {:else}
    <button data-needs="control" class="btn btn-primary" disabled={!!busy} onclick={() => pick('clear')}>{busy === 'clear' ? 'One moment' : one ? 'The plate is clear, queue it' : 'The plates are clear, queue it'}</button>
    {@render later(false)}
  {/if}
</div>
{#if err}<p class="err" role="alert">{err}</p>{/if}

<style>
  .q { margin: 0 0 0.9rem; font-size: 0.92rem; }
  .steps { display: flex; flex-direction: column; gap: 0.5rem; }
  .steps .btn { width: 100%; justify-content: center; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
