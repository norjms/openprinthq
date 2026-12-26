<script>
  // Clear a paused printer's alerts: asks whether the print should go on too, as OrcaSlicer's error window does.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { clearAsk } from 'openprinthq-ui';
  import ModalShell from '$lib/components/ModalShell.svelte';

  /** act is what a status menu takes: again or resume, and clearAlerts. */
  let { name = '', why = [], act = {}, onclose = () => {} } = $props();
  const ask = $derived(clearAsk(act));
  let busy = $state(''), err = $state('');
  async function go(c) {
    busy = c.label; err = '';
    try { await c.run(); onclose(); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = ''; }
  }
</script>

<ModalShell title={ask.question} subtitle={name} width="460px" busy={!!busy} {onclose}>
  {#each why as w (w.title)}<p class="w"><b>{w.title}</b>{#if w.more}<br />{w.more}{/if}</p>{/each}
  <div class="steps">
    {#each ask.choices as c (c.label)}
      <button class="btn {c.tone === 'primary' ? 'btn-primary' : ''}" disabled={!!busy} onclick={() => go(c)}>{busy === c.label ? 'One moment' : c.label}</button>
    {/each}
  </div>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  .w { margin: 0 0 0.8rem; font-size: 0.92rem; }
  .steps { display: flex; flex-direction: column; gap: 0.5rem; }
  .steps .btn { width: 100%; justify-content: center; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
