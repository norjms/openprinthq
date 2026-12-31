<script>
  import Card from './Card.svelte';
  import { kept, put } from './store.svelte.js';
  const s = $derived(kept.s);
  let mp = $state({ mat: '', price: '' });
  function add(e) {
    e.preventDefault();
    if (!mp.mat || mp.price === '') return;
    put({ material_prices: { ...(s.material_prices || {}), [mp.mat.toUpperCase()]: Number(mp.price) } }).then(() => (mp = { mat: '', price: '' })).catch(() => {});
  }
  function drop(mat) { const m = { ...s.material_prices }; delete m[mat]; put({ material_prices: m }).catch(() => {}); }
</script>

<Card id="unit-costs" title="Cost per unit" about="Filament price comes from Spoolman when the color is linked to a Spoolman filament with a price, else from these prices. Printers can have their own hourly rate.">
  {#if s}
    <div class="grid grid-cols-2 gap-3">
      <div class="ah-field"><label for="mpk">Filament price per kg</label><input id="mpk" class="input" type="number" min="0" step="0.5" value={s.default_material_price} onchange={(e) => put({ default_material_price: Number(e.currentTarget.value) })} /></div>
      <div class="ah-field"><label for="phr">Printer time per hour</label><input id="phr" class="input" type="number" min="0" step="0.05" value={s.printer_hourly_rate} onchange={(e) => put({ printer_hourly_rate: Number(e.currentTarget.value) })} /></div>
    </div>
    <div class="lbl" style="margin:6px 0 0">Price per kg by material (optional)</div>
    <div class="flex flex-wrap gap-2">
      {#each Object.entries(s.material_prices || {}) as [mat, v] (mat)}
        <span class="chip">{mat}: {v}<button class="muted hover:underline" style="background:none;border:0;cursor:pointer" onclick={() => drop(mat)}>Remove</button></span>
      {/each}
    </div>
    <form class="flex flex-wrap gap-2" onsubmit={add}>
      <input class="input" style="width:8rem" placeholder="PETG" aria-label="Material" bind:value={mp.mat} /><input class="input" style="width:8rem" type="number" min="0" step="0.5" placeholder="per kg" aria-label="Price per kg" bind:value={mp.price} /><button class="btn">Add price</button>
    </form>
  {/if}
</Card>
