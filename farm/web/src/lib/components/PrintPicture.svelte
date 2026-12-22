<script>
  // The picture of a print, or a plain cube when there is none. A picture that does not load becomes the cube too,
  // and is not asked for again until its address changes.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import Icon from '$lib/components/AppIcon.svelte';
  /** @type {{ src?: string | null, alt?: string, size?: number, loading?: 'lazy' | 'eager' }} */
  let { src = null, alt = '', size = 28, loading = 'eager' } = $props();
  let failed = $state(null);
</script>

{#if src && src !== failed}
  <img {src} {alt} {loading} onerror={() => (failed = src)} />
{:else}
  <span class="none"><Icon name="cube" {size} /></span>
{/if}

<style>
  img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .none { width: 100%; height: 100%; display: grid; place-items: center; color: var(--ah-text-2); }
</style>
