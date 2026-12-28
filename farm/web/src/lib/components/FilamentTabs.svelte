<script>
  // Filament's two pages: the spools you have, and the filaments your printers and slicer know.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base } from '#lib/base.js';
  /** @type {{ at: 'spools' | 'library' }} */
  let { at } = $props();
</script>

<nav class="ah-seg tabs" aria-label="Filament">
  <a href="{base}/app/filament" aria-current={at === 'spools' ? 'page' : undefined}>Spools</a>
  <a href="{base}/app/filament/library" aria-current={at === 'library' ? 'page' : undefined}>Filaments</a>
</nav>

<style>
  .tabs { align-self: flex-start; flex: none; gap: 2px; }
  .tabs a { font: 13px var(--ah-font-sans); padding: 5px 14px; border-radius: var(--ah-radius-pill); white-space: nowrap; text-decoration: none; color: var(--ah-text-2); }
  .tabs a:hover { color: var(--ah-text); }
  .tabs a[aria-current] { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
</style>
