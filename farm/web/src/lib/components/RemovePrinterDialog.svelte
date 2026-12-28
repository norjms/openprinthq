<script>
  // Confirm, then remove a printer from the farm. Used by the Printers list
  // and the printer page; names the printer so the right one goes.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { removePrinter, removeQuestion, removeErrorText, printerName, REMOVE_EXPLAINER } from '#lib/removePrinter.js';

  let { printer, onclose = () => {}, onremoved = () => {} } = $props();

  let busy = $state(false);
  let err = $state(null);

  async function go() {
    busy = true; err = null;
    try {
      await removePrinter(api, printer?.id);
      onremoved(printer);
    } catch (e) {
      err = removeErrorText(e);
      busy = false;
    }
  }
</script>

<ModalShell title="Remove printer" subtitle={printerName(printer?.name)} width="440px" {busy} {onclose}>
  <p class="q" data-testid="remove-question">{removeQuestion(printer?.name)}</p>
  <p class="muted tiny">{REMOVE_EXPLAINER}</p>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}
    <button class="btn btn-ghost btn-sm" onclick={() => onclose()} disabled={busy}>Cancel</button>
    <button class="btn btn-danger btn-sm" onclick={go} disabled={busy} data-testid="remove-confirm">
      {busy ? 'Removing' : `Remove ${printerName(printer?.name)}`}
    </button>
  {/snippet}
</ModalShell>

<style>
  .q { margin: 0 0 0.6rem; font-size: 0.95rem; font-weight: 600; }
  .tiny { font-size: 0.82rem; line-height: 1.5; margin: 0; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.7rem 0 0; }
</style>
