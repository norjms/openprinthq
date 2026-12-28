<script>
  // The window the order dialogs open in. Escape and a click beside it close it.
  let { title, onclose, wide = false, children } = $props();
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />
<div class="fixed inset-0 z-40 bg-black/40 grid place-items-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="panel p-5 w-full {wide ? 'max-w-3xl' : 'max-w-xl'} max-h-[92vh] overflow-auto text-sm flex flex-col gap-3" role="dialog" aria-modal="true" aria-label={title}>
    <h3 class="font-semibold text-lg">{title}</h3>
    {@render children()}
  </div>
</div>
