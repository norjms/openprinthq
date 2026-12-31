<script>
  // An order that comes from no store: a market, a phone call, a friend.
  import { api, dueAt } from '#lib/api.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  import Dialog from './Dialog.svelte';
  import SkuInput from './SkuInput.svelte';

  let { list = [], onclose, onsaved = () => {} } = $props();
  let f = $state({ first_name: '', last_name: '', email: '', total: '', paid: false, due_date: '', note: '', lines: [{ sku: '', quantity: 1, text: '' }] });
  let busy = $state(false);
  async function save() {
    busy = true;
    const r = await attempt(() => api.post('/api/orders', { customer: { first_name: f.first_name, last_name: f.last_name, email: f.email }, total: f.total === '' ? null : Number(f.total),
      paid: f.paid, due_date: dueAt(f.due_date), note: f.note || null,
      lines: f.lines.filter((l) => l.sku).map((l) => ({ sku: l.sku, quantity: Number(l.quantity) || 1, options: l.text.trim() ? [{ name: 'Text', value: l.text.trim() }] : [] })) }));
    busy = false;
    if (r) { toast(`Order #${r.number} is made`); onsaved(); }
  }
</script>

<Dialog title="New order" wide {onclose}>
  <div class="grid grid-cols-3 gap-2">
    <input class="input" placeholder="First name" aria-label="First name" bind:value={f.first_name} />
    <input class="input" placeholder="Last name" aria-label="Last name" bind:value={f.last_name} />
    <input class="input" type="email" placeholder="Email (optional)" aria-label="Email" bind:value={f.email} />
  </div>
  {#each f.lines as l, i}
    <div class="flex gap-2 items-start">
      <input class="input" style="width:5rem" type="number" min="1" max="500" aria-label="How many of item {i + 1}" bind:value={l.quantity} />
      <SkuInput bind:value={l.sku} {list} label="Item {i + 1}" />
      <input class="input flex-1" placeholder="Text for it, like an engraving (optional)" aria-label="Text for item {i + 1}" bind:value={l.text} />
      {#if f.lines.length > 1}<button class="btn sm" onclick={() => f.lines.splice(i, 1)} aria-label="Take item {i + 1} off">Remove</button>{/if}
    </div>
  {/each}
  <div><button class="btn sm" onclick={() => f.lines.push({ sku: '', quantity: 1, text: '' })}>Add an item</button></div>
  <div class="grid grid-cols-2 gap-2">
    <label>Order total <input class="input" type="number" min="0" step="0.01" bind:value={f.total} /></label>
    <label>Due date (optional) <input class="input" type="date" bind:value={f.due_date} /></label>
  </div>
  <input class="input" placeholder="Note (optional)" aria-label="Note" bind:value={f.note} />
  <label class="flex items-center gap-2"><input type="checkbox" bind:checked={f.paid} /> It is paid: it goes to the farm like a paid store order</label>
  <div class="flex gap-2 justify-end"><button class="btn" onclick={onclose}>Cancel</button>
    <button class="btn primary" disabled={busy || (!f.first_name && !f.last_name) || !f.lines.some((l) => l.sku)} onclick={save}>Make the order</button></div>
</Dialog>
