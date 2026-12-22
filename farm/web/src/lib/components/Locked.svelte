<script>
  // A panel worth seeing but not using: without the permission its buttons and boxes are disabled, its values stay.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { can } from '$lib/rights.js';
  let { needs = 'control', children } = $props();
  const locked = $derived(!$can[needs]);
</script>

<fieldset class="locked" disabled={locked} data-locked={locked ? needs : undefined}>{@render children?.()}</fieldset>

<style>
  /* No box of its own: the panel lays out as if this were not here. */
  .locked { display: contents; }
  .locked:disabled :global([role='button']), .locked:disabled :global(input[type='range']) { pointer-events: none; }
</style>
