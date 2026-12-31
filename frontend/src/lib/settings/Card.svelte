<script>
  // One card of the Settings page: its title and a line about it.
  /** @type {{ id?: string, title: string, about?: string, children?: import('svelte').Snippet, side?: import('svelte').Snippet, [k: string]: any }} */
  let { id, title, about = '', children, side, ...rest } = $props();
</script>

<section class="ah-glass ah-card" {id} {...rest}>
  {#if side}<div class="ah-kv" style="flex-wrap:wrap"><h2 class="ah-card-title">{title}</h2>{@render side()}</div>{:else}<h2 class="ah-card-title">{title}</h2>{/if}
  {#if about}<p class="ah-muted" style="margin-top:-6px">{about}</p>{/if}
  {@render children?.()}
</section>
