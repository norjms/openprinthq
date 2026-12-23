<script>
  // The tab row of a page the farm shares with the hub: the hub's tabs open there, the one without an address is
  // this page.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  /** @type {{ label: string, tabs: { label: string, href?: string }[] }} */
  let { label, tabs } = $props();
</script>

<nav class="ah-seg hubtabs" aria-label={label}>
  {#each tabs as t (t.label)}
    {#if t.href}<a href={t.href} data-sveltekit-reload>{t.label}</a>{:else}<span aria-current="page">{t.label}</span>{/if}
  {/each}
</nav>

<style>
  .hubtabs { align-self: flex-start; flex: none; flex-wrap: wrap; gap: 2px; }
  .hubtabs a, .hubtabs span { font: 13px var(--ah-font-sans); padding: 5px 12px; border-radius: var(--ah-radius-pill); white-space: nowrap; text-decoration: none; color: var(--ah-text-2); }
  .hubtabs a:hover { color: var(--ah-text); }
  .hubtabs span { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
</style>
