<script>
  // Filament's pages: the spools you have, where you keep them, the filaments your printers and slicer know, what they cost, and which
  // materials count as the same.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base } from '#lib/base.js';
  /** @type {{ at: 'spools' | 'locations' | 'library' | 'prices' | 'same' }} */
  let { at } = $props();
  const TABS = [['spools', '', 'Spools'], ['locations', '/locations', 'Locations'], ['library', '/library', 'Filaments'], ['prices', '/prices', 'Prices'], ['same', '/same', 'Same material']];
</script>

<nav class="ah-seg tabs" aria-label="Filament">
  {#each TABS as [id, path, label] (id)}<a href="{base}/app/filament{path}" aria-current={at === id ? 'page' : undefined}>{label}</a>{/each}
</nav>

<style>
  .tabs { align-self: flex-start; flex: none; gap: 2px; }
  .tabs a { font: 13px var(--ah-font-sans); padding: 5px 14px; border-radius: var(--ah-radius-pill); white-space: nowrap; text-decoration: none; color: var(--ah-text-2); }
  .tabs a:hover { color: var(--ah-text); }
  .tabs a[aria-current] { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
</style>
