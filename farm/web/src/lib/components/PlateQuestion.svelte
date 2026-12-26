<script>
  // Asked before a job is queued again for a printer whose plate is not marked clear: it would start on top of the last print.
  // SPDX-License-Identifier: AGPL-3.0-or-later

  /** names: the printers whose plate is not marked clear. hold: also offer to queue it without starting it.
   *  onpick('clear' | 'hold') does the work; what it throws is shown here. */
  let { names = [], hold = true, onpick = async () => {} } = $props();
  let busy = $state(''), err = $state('');
  const one = $derived(names.length === 1);
  async function pick(what) {
    busy = what; err = '';
    try { await onpick(what); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = ''; }
  }
</script>

<p class="q" data-testid="plate-question">{one ? `${names[0]}'s plate isn't marked clear.` : `These plates aren't marked clear: ${names.join(', ')}.`} The last print may still be on it, and this one would start on top.</p>
<div class="steps">
  <button data-needs="control" class="btn btn-primary" disabled={!!busy} onclick={() => pick('clear')}>{busy === 'clear' ? 'One moment' : one ? 'The plate is clear, queue it' : 'The plates are clear, queue it'}</button>
  {#if hold}<button data-needs="queue" class="btn" disabled={!!busy} onclick={() => pick('hold')}>{busy === 'hold' ? 'One moment' : 'Queue it, but hold it until I release it'}</button>{/if}
</div>
{#if err}<p class="err" role="alert">{err}</p>{/if}

<style>
  .q { margin: 0 0 0.9rem; font-size: 0.92rem; }
  .steps { display: flex; flex-direction: column; gap: 0.5rem; }
  .steps .btn { width: 100%; justify-content: center; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
