<script>
  import Page from '#lib/Page.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  import { Icon } from 'openprinthq-ui';
  import { session } from '#lib/session.svelte.js';
  let include = $state('live');
  const mayChange = $derived((session.me?.perms || []).some((x) => x !== 'view'));
  let plan = $state(null);
  let showAll = $state(false);
  async function load() { plan = await api.get(`/api/planner?include=${include}`); }
  onMount(load);
  let making = $state(false);
  async function pos() {
    making = true;
    try {
      const r = await attempt(() => api.post(`/api/planner/purchase-orders?include=${include}`));
      if (!r) return;
      const alone = r.no_supplier?.length ? ` No supplier in InvenTree yet: ${r.no_supplier.join(', ')}.` : '';
      toast(r.purchase_orders.length ? `Made in InvenTree: ${r.purchase_orders.join(', ')}. Check and place them there.${alone}` : `Nothing to order.${alone}`, 'ok', 9000);
      await load();
    } catch {} finally { making = false; }
  }
  async function unwant(w) { await attempt(() => api.del(`/api/alerts/filament-wanted/${w.index}`)); await load(); }
  // Brand and name, and what it is made of where the name doesn't say.
  const product = (c) => [c.vendor, c.name, c.material && !`${c.name || ''}`.toUpperCase().includes(c.material.toUpperCase()) ? `(${c.material})` : ''].filter(Boolean).join(' ');
  const fil = $derived(plan ? plan.filament.filter((x) => showAll || x.buy_spools > 0) : []);
  const parts = $derived(plan ? plan.parts.filter((x) => showAll || x.short > 0) : []);
</script>

<Page title="Shopping list" description={`Covers open orders, the print queue and the supply buffer for each ${include === 'live' ? 'live ' : ''}product.`}>
{#snippet actions()}
  <div class="ah-seg" role="group" aria-label="Which products">
    <button type="button" aria-pressed={include === 'live'} onclick={() => { include = 'live'; load(); }}>Live products</button>
    <button type="button" aria-pressed={include === 'all'} onclick={() => { include = 'all'; load(); }}>All products (planning)</button>
  </div>
  <label class="flex items-center gap-2"><input type="checkbox" bind:checked={showAll} /> Show covered items</label>
  <a class="btn" href={`/api/planner.csv?include=${include}`}><Icon name="download" size={16} />Download CSV</a>
  {#if mayChange && session.me?.links?.inventree}<button class="btn primary" disabled={making || !plan?.parts.some((p) => p.buy_packs)} onclick={pos}>{making ? 'Making the orders…' : 'Create purchase orders'}</button>{/if}
{/snippet}
{#if plan}
  <div class="grid gap-[14px] xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" style="flex:1;min-height:0">
    <section class="ah-glass ah-card ah-scroll">
      <h2 class="ah-card-title">Filament</h2>
      <table class="grid">
        <thead><tr><th>Filament</th><th class="text-right">Need</th><th class="text-right">Have</th><th class="text-right">Buy</th><th>What to buy</th><th>Where to buy</th></tr></thead>
        <tbody>
          {#each fil as f}
            <tr>
              <td><span class="inline-flex items-center gap-2"><span class="swatch" style="background:{f.color_hex || 'transparent'}"></span>{f.label}</span><div class="text-xs muted">{f.used_by.join(', ')}</div>
                {#each f.wanted || [] as w (w.index)}<div class="text-xs muted">Asked for by {w.by || 'someone'}{w.for ? `: ${w.for}` : ''} {#if mayChange}<button class="underline" onclick={() => unwant(w)}>Take off the list</button>{/if}</div>{/each}</td>
              <td class="text-right whitespace-nowrap">{f.required_g} g</td><td class="text-right whitespace-nowrap">{f.on_hand_g} g</td>
              <td class="text-right whitespace-nowrap">{#if f.buy_spools}<span class="chip bad">{f.buy_spools} spool{f.buy_spools > 1 ? 's' : ''}</span>{:else}<span class="chip ok">Covered</span>{/if}</td>
              <td class="text-xs">{#if f.catalog}<span class="inline-flex items-center gap-2"><span class="swatch" style="background:{f.catalog.color_hex || 'transparent'}"></span>{product(f.catalog)}</span>{:else}<span class="muted">{f.any_color ? `Any color of ${f.material}` : 'No good match in your filament library'}</span>{/if}</td>
              <td class="text-xs">{#if f.shop}<a class="underline" target="_blank" rel="noopener" href={f.shop.link}>{f.shop.name}</a>{:else if f.catalog}<span class="muted">No shop on file</span>{/if}</td>
            </tr>
          {:else}<tr><td colspan="6" class="muted text-center py-6">Nothing to buy.</td></tr>{/each}
        </tbody>
      </table>
    </section>
    <section class="ah-glass ah-card ah-scroll">
      <h2 class="ah-card-title">Parts and packaging</h2>
      <table class="grid">
        <thead><tr><th>Part</th><th class="text-right">Need</th><th class="text-right">Have</th><th class="text-right">On order</th><th class="text-right">Buy</th><th>Supplier</th></tr></thead>
        <tbody>
          {#each parts as p}
            <tr>
              <td>{p.name}<div class="text-xs muted">{p.used_by.join(', ')}</div></td>
              <td class="text-right">{p.required}</td><td class="text-right">{p.on_hand}</td><td class="text-right">{p.on_order || ''}</td>
              <td class="text-right">{#if p.buy_packs}<span class="chip bad">{p.buy_packs} pack{p.buy_packs > 1 ? 's' : ''}</span>{:else}<span class="chip ok">Covered</span>{/if}</td>
              <td class="text-xs">{#if p.supplier}{#if p.supplier.link}<a class="underline" target="_blank" href={p.supplier.link}>{p.supplier.name || 'buy'}</a>{:else}{p.supplier.name}{/if}{:else}<span class="muted">No supplier</span>{/if}</td>
            </tr>
          {:else}<tr><td colspan="6" class="muted text-center py-6">Nothing to buy.</td></tr>{/each}
        </tbody>
      </table>
    </section>
  </div>
{/if}
</Page>
