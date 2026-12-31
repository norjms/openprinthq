<script>
  // Settings of the hub that are on or off. A switch goes back where it was when the hub refuses the change.
  import Card from './Card.svelte';
  import { kept, put } from './store.svelte.js';
  /** @type {{ id?: string, title?: string, about?: string, items: [string, string, string, string?][], bare?: boolean }} */
  let { id, title = '', about = '', items, bare = false } = $props();
  async function flip(key) {
    const was = kept.s[key];
    kept.s[key] = !was;
    try { await put({ [key]: !was }); } catch { kept.s[key] = was; }
  }
</script>

{#snippet rows()}
  {#each items as [key, name, help, label] (key)}
    <div class="panel ah-kv" style="padding:12px 16px"><div><div style="font-weight:600">{name}</div><div class="ah-muted">{help}</div></div>
      <button class="toggle {kept.s?.[key] ? 'on' : ''}" role="switch" aria-checked={!!kept.s?.[key]} aria-label={label || name} disabled={!kept.s} onclick={() => flip(key)}></button></div>
  {/each}
{/snippet}

{#if bare}{@render rows()}{:else}<Card {id} {title} {about}>{@render rows()}</Card>{/if}
