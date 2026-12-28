<script>
  // A SKU, picked from your products by SKU, name or color.
  let { value = $bindable(''), list = [], label = 'SKU' } = $props();
  const hit = $derived(list.find((x) => x.sku === value));
  const id = $props.id();
</script>

<div class="min-w-0 flex-1">
  <input class="input" list={id} aria-label={label} placeholder="SKU or name" bind:value />
  <datalist id={id}>{#each list as x (x.sku)}<option value={x.sku}>{x.title}{x.color ? `, ${x.color}` : ''}</option>{/each}</datalist>
  {#if value}<div class="text-xs {hit ? 'muted' : 'text-amber-600'}">{hit ? `${hit.title}${hit.color ? `, ${hit.color}` : ''}` : 'No product has this SKU'}</div>{/if}
</div>
