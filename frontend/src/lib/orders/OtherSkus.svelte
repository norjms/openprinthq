<script>
  // Your other SKUs: a second name for a product, or a set of several.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { can } from '#lib/session.svelte.js';
  import Dialog from './Dialog.svelte';
  import SkuInput from './SkuInput.svelte';

  /** start: a SKU from an order that no product has; the form opens with it. */
  let { start = null, list = [], onclose, onsaved = () => {} } = $props();
  let rows = $state(null), edit = $state(null), busy = $state(false);
  const blank = (sku = '') => ({ id: null, sku, note: '', items: [{ sku: '', qty: 1 }] });
  async function load() { rows = await api.get('/api/sku-aliases').catch(() => []); }
  onMount(() => { load(); if (start != null) edit = blank(start); });
  async function save() {
    busy = true;
    const body = { sku: edit.sku, note: edit.note || null, items: edit.items.filter((i) => i.sku).map((i) => ({ sku: i.sku, qty: Number(i.qty) || 1 })) };
    const r = await attempt(() => (edit.id ? api.put(`/api/sku-aliases/${edit.id}`, body) : api.post('/api/sku-aliases', body)));
    busy = false;
    if (r) { edit = null; await load(); onsaved(r.orders_fixed); }
  }
  async function drop(r) { if (await attempt(() => api.del(`/api/sku-aliases/${r.id}`), `${r.sku} is off the list`)) load(); }
</script>

<Dialog title="Other SKUs" wide {onclose}>
  <p class="muted">A store may call a product something else, or sell several as one set. Say here what such a SKU stands for, and its orders print the right things.</p>
  {#if edit}
    <div class="flex flex-col gap-2" data-testid="sku-form">
      <label>SKU in the store <input class="input" bind:value={edit.sku} /></label>
      <span class="font-medium">It prints</span>
      {#each edit.items as item, i}
        <div class="flex gap-2 items-start">
          <input class="input" style="width:5rem" type="number" min="1" max="500" aria-label="How many" bind:value={item.qty} />
          <SkuInput bind:value={item.sku} {list} label="Product {i + 1}" />
          {#if edit.items.length > 1}<button class="btn sm" onclick={() => edit.items.splice(i, 1)} aria-label="Take product {i + 1} off">Remove</button>{/if}
        </div>
      {/each}
      <div><button class="btn sm" onclick={() => edit.items.push({ sku: '', qty: 1 })}>Add a product</button></div>
      <label>Note (optional) <input class="input" bind:value={edit.note} /></label>
      <div class="flex gap-2 justify-end"><button class="btn" onclick={() => (edit = null)}>Back</button>
        <button class="btn primary" disabled={busy || !edit.sku || !edit.items.some((i) => i.sku)} onclick={save}>Save</button></div>
    </div>
  {:else}
    {#if rows?.length}
      <table class="grid"><thead><tr><th>SKU</th><th>Prints</th><th>Note</th><th></th></tr></thead><tbody>
        {#each rows as r (r.id)}<tr><td class="font-medium">{r.sku}</td>
          <td>{#each r.items as i}<div>{i.qty} x {i.title || 'a product that is gone'}{i.color ? `, ${i.color}` : ''}</div>{/each}</td><td class="muted">{r.note || ''}</td>
          <td class="text-right whitespace-nowrap">{#if can('store')}<button class="btn sm" onclick={() => (edit = { id: r.id, sku: r.sku, note: r.note || '', items: r.items.map((i) => ({ sku: i.sku || '', qty: i.qty })) })}>Edit</button>
            <button class="btn sm" onclick={() => drop(r)}>Remove</button>{/if}</td></tr>{/each}
      </tbody></table>
    {:else if rows}<p class="muted">None yet.</p>{/if}
    <div class="flex gap-2 justify-end">{#if can('store')}<button class="btn primary" onclick={() => (edit = blank())}>Add a SKU</button>{/if}<button class="btn" onclick={onclose}>Close</button></div>
  {/if}
</Dialog>
