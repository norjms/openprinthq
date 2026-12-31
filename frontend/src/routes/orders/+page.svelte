<script>
  import Page from '#lib/Page.svelte';
  import { onMount } from 'svelte';
  import { api, fmtMoney, ago } from '#lib/api.js';
  import { statusText } from '#lib/statusText.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  import { can } from '#lib/session.svelte.js';
  import { farmPage } from '#lib/nav.svelte.js';
  import NewOrder from '#lib/orders/NewOrder.svelte';
  import OtherSkus from '#lib/orders/OtherSkus.svelte';
  import OwnFile from '#lib/orders/OwnFile.svelte';
  import Adjust from '#lib/tabs/Adjust.svelte';
  import Steps from '#lib/orders/Steps.svelte';
  import OrderSteps from '#lib/orders/OrderSteps.svelte';
  let orders = $state([]);
  let skus = $state([]);
  let open = $state(null);          // { what: 'new' | 'skus' | 'file', ... }
  async function show(what, more = {}) { open = { what, ...more }; if (['new', 'skus'].includes(what) && !skus.length) skus = await api.get('/api/skus').catch(() => []); }
  async function setStatus(o, status, said) { if (await attempt(() => api.post(`/api/orders/${o.id}/status`, { status }), said)) load(); }
  const saved = (n) => { if (n) toast(n === 1 ? '1 open order line was fixed' : `${n} open order lines were fixed`); load(); };
  let connected = $state([]);
  let shipping = $state(null);      // { order, company, number, url }
  const POLL = { woo: 'poll-orders', shopify: 'poll-shopify-orders', etsy: 'poll-etsy-orders' };
  const LABEL = { woo: 'WooCommerce', shopify: 'Shopify', etsy: 'Etsy' };
  async function load() { orders = await api.get('/api/orders'); }
  onMount(async () => {
    load();
    api.get('/api/farm/settings').then((s) => (routing = s.order_routing)).catch(() => {});
    try { connected = (await api.get('/api/stores')).connected; } catch { connected = ['woo']; }
  });
  let routing = $state(null);       // 'hub' | 'off'
  const waits = (o) => o.status === 'processing' && !o.is_test && o.lines.some((l) => !l.farm_job_ids.length && !l.quote);
  async function send(o) {
    const r = await attempt(() => api.post(`/api/orders/${o.id}/send`));
    if (r) toast(r.problems?.length ? `Not all of it was sent: ${r.problems.join('; ')}` : `${r.jobs} print ${r.jobs === 1 ? 'job' : 'jobs'} added to the print queue`, r.problems?.length ? 'bad' : 'ok', 7000);
    load();
  }
  async function cancel(o) {
    if (o.status === 'processing' && !confirm(`Cancel order ${o.number}? Its prints that have not started leave the print queue. If it was paid, the money goes back by hand: the hub does not refund it.`)) return;
    setStatus(o, 'cancelled', `${o.number} is canceled`);
  }
  const day = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  async function poll() {
    for (const c of connected) await api.post(`/api/actions/${POLL[c]}`);
    toast(`Checking ${connected.map((c) => LABEL[c]).join(', ')}…`);
    setTimeout(load, 4000);
  }
  async function ship() {
    const { order, ...tracking } = shipping;
    const r = await attempt(() => api.post(`/api/orders/${order.id}/ship`, tracking), order.channel === 'hub' || order.store_gone ? 'Marked shipped' : `Marked shipped on ${order.store}`);
    if (r) { shipping = null; load(); }
  }
  const hasSteps = $derived(orders.some((o) => o.steps?.length || o.problem));
  const left = $derived(shipping?.order.steps?.filter((s) => !s.done).map((s) => s.name) ?? []);
  const storeNames = $derived(connected.map((c) => LABEL[c]).join(', ') || 'your stores');
</script>

<Page title="Orders" description={`From ${storeNames} (webhooks and a 10 minute check). Stock is one pool across every store.`}>
{#snippet actions()}{#if can('store')}<button class="btn primary" onclick={() => show('new')}>New order</button>{/if}<button class="btn" onclick={() => show('skus')}>Other SKUs</button>{#if can('settings')}<button class="btn" onclick={() => show('steps')}>Steps</button>{/if}<button class="btn" onclick={poll} disabled={!connected.length}>Check stores now</button>{/snippet}
<section class="ah-glass ah-card ah-scroll" style="flex:1">
  {#if routing === 'off' && orders.some(waits)}<p class="text-sm mb-2" data-testid="by-hand">Paid orders are not sent to the printers by themselves. Press Send to printers on each, or let the hub do it: <a class="underline" href="/settings?tab=shop#store-orders">Settings, Store orders</a>.</p>{/if}
  <h2 class="ah-card-title">{orders.length} {orders.length === 1 ? 'order' : 'orders'}</h2>
  <table class="grid">
    <thead><tr><th>Order</th><th>Store</th><th>Placed</th><th>Customer</th><th>Status</th><th>Items</th><th class="text-right">Total</th><th>Printing</th>{#if hasSteps}<th>Before shipping</th>{/if}<th>Parts</th><th></th></tr></thead>
    <tbody>
      {#each orders as o}
        <tr data-testid="order-{o.number}">
          <td class="whitespace-nowrap">{#if o.store_url}<a class="font-medium underline" target="_blank" href={o.store_url}>{isNaN(o.number) ? '' : '#'}{o.number}</a>{:else}<span class="font-medium">{isNaN(o.number) ? '' : '#'}{o.number}</span>{/if}{#if o.is_test} <span class="chip warn">test</span>{/if}</td>
          <td class="text-sm">{o.store}{#if o.store_gone}<div class="text-xs muted">no longer connected</div>{/if}</td>
          <td class="text-xs muted">{ago(o.placed_at)}{#if o.due_at && ['processing', 'on-hold', 'pending'].includes(o.status)}<div class="whitespace-nowrap">due {day(o.due_at)}</div>{/if}</td>
          <td>{o.customer || ''}</td>
          <td><span class="chip {o.status === 'completed' ? 'ok' : o.status === 'processing' ? 'warn' : ''}">{statusText(o.status)}</span></td>
          <td class="text-sm">{#each o.lines as l}<div class="py-0.5">
              {#if l.model_id && !l.parts}<a class="hover:underline" href={`/models/${l.model_id}`}>{l.qty} x {l.name}</a>{:else}<span>{l.qty} x {l.name}</span>{/if}
              {#if l.parts}<div class="text-xs muted">{#each l.parts as p, i}{i ? ', ' : 'Prints '}{p.qty} x {p.title}{p.color ? ` (${p.color})` : ''}{/each}</div>
              {:else if l.quote}<div class="text-xs"><a class="underline" href={`/quotes?quote=${l.quote.id}`}>Instant quote #{l.quote.id}</a>{#if l.quote.status === 'ordered'} <span class="chip warn">waits for your review</span>{/if}</div>
              {:else if !l.model_id}<span class="chip bad">Unknown SKU {l.sku || '(none)'}</span>{#if l.sku && can('store')} <button class="btn sm" onclick={() => show('skus', { start: l.sku })}>Say what it is</button>{/if}{/if}
              {#each l.options || [] as x}<div class="text-xs"><span class="muted">{x.name}:</span> {x.value}</div>{/each}
              {#if l.make?.made}<div class="text-xs">Made: <a class="underline break-all" href={l.make.made.download}>{l.make.made.filename}</a>{#if !l.file_id && !l.farm_job_ids.length}<div class="muted">Download it and slice it {#if farmPage('/app/files')}under <a class="underline" href={farmPage('/app/files')} data-sveltekit-reload>Loose files</a> or {/if}on your computer. Then give this line its own file.</div>{/if}</div>{/if}
              {#if l.make?.problem}<div class="text-xs"><span class="chip warn">Text too long</span> {l.make.problem}</div>{/if}
              {#if l.make?.file && can('models') && !l.farm_job_ids.length && !l.file_id && ['processing', 'on-hold', 'pending'].includes(o.status)}<button class="btn sm" onclick={() => show('make', { order: o, line: l })}>{l.make.made ? 'Make it again' : 'Make it'}</button>{/if}
              {#if can('store') && !l.farm_job_ids.length && (l.file_id || l.options?.length || l.made_each) && ['processing', 'on-hold', 'pending'].includes(o.status)}<button class="btn sm" onclick={() => show('file', { order: o, line: l })}>{l.file_id ? 'Has its own file' : 'Give it its own file'}</button>{/if}
            </div>{/each}{#if o.note}<div class="text-xs muted" title="Note from the buyer">"{o.note}"</div>{/if}</td>
          <td class="text-right">{fmtMoney(o.total, o.currency)}{#if o.refunded && o.status !== 'refunded'}<div class="text-xs"><span class="chip warn">{fmtMoney(o.refunded, o.currency)} refunded</span></div>{/if}</td>
          <td class="text-sm">{#if o.print}{#if o.print.printed_at}<span class="chip ok">printed</span>{:else if o.print.jobs}{#each Object.entries(o.print.by_status) as [k, n]}<span class="chip {k === 'completed' ? 'ok' : k === 'failed' ? 'bad' : ''}">{n} {k.replace('_', ' ')}</span> {/each}{:else if o.print.errors.length}<span class="chip bad">not sent</span>{:else}<span class="muted text-xs">not sent</span>{/if}{#if o.print.errors.length}<div class="text-xs" style="color:var(--bad)">{o.print.errors.join('; ')}</div>{/if}{/if}</td>
          {#if hasSteps}<td>{#if o.steps?.length || o.problem}<OrderSteps order={o} onchange={load} />{/if}</td>{/if}
          <td>{#if o.consumed}{#if o.deducted}<span class="chip ok">deducted</span>{/if}{:else if o.status === 'completed'}<span class="chip warn">pending</span>{:else if ['processing', 'on-hold', 'pending'].includes(o.status)}<span class="chip">reserved</span>{/if}</td>
          <td><div class="flex flex-wrap gap-1">{#if can('store') && (o.channel === 'hub' || o.store_gone) && ['pending', 'on-hold'].includes(o.status)}<button class="btn sm" onclick={() => setStatus(o, 'processing', `${o.number} is paid`)}>Paid</button>{/if}{#if can('farm_queue') && waits(o)}<button class="btn sm" onclick={() => send(o)}>{o.print?.jobs ? 'Send the rest' : o.print?.errors?.length ? 'Send it again' : 'Send to printers'}</button>{/if}{#if can('store') && (o.channel === 'hub' || o.store_gone) && ['pending', 'on-hold', 'processing'].includes(o.status)}<button class="btn sm" onclick={() => cancel(o)}>Cancel</button>{/if}{#if can('store') && ['processing', 'on-hold'].includes(o.status)}<button class="btn sm" onclick={() => (shipping = { order: o, company: '', number: '', url: '' })}>Mark shipped</button>{/if}</div></td>
        </tr>
      {:else}<tr><td colspan={hasSteps ? 11 : 10} class="muted text-center py-6">No orders yet.</td></tr>{/each}
    </tbody>
  </table>
</section>
</Page>

{#if shipping}
  <div class="fixed inset-0 z-40 bg-black/40 flex items-center justify-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && (shipping = null)}>
    <div class="panel p-5 w-full max-w-md" role="dialog" aria-modal="true" aria-label="Mark order shipped">
      <h3 class="font-semibold text-lg mb-1">Ship order #{shipping.order.number}</h3>
      <p class="text-sm muted mb-4">{#if shipping.order.channel === 'hub'}This order is in no store, so nobody is told: only its status changes here.{:else if shipping.order.store_gone}{shipping.order.store} is no longer connected, so the store and the customer are not told: only its status changes here.{:else}Marks it shipped on {shipping.order.store}{shipping.order.channel === 'woo' ? ' (completed)' : ''} and tells the customer. Tracking is optional, but Etsy asks for it on US orders over $10.{/if}</p>
      {#if shipping.order.problem || left.length}<p class="text-sm mb-4" data-testid="not-ready"><span class="chip warn">Not ready</span> {[shipping.order.problem, left.length ? `Still to do: ${left.join(', ')}.` : null].filter(Boolean).join(' ')}</p>{/if}
      <form class="space-y-3" onsubmit={(e) => { e.preventDefault(); ship(); }}>
        <label class="block text-sm"><span class="font-medium">Carrier</span><input class="input w-full mt-1" bind:value={shipping.company} placeholder="USPS, UPS, FedEx…" /></label>
        <label class="block text-sm"><span class="font-medium">Tracking number</span><input class="input w-full mt-1" bind:value={shipping.number} /></label>
        {#if shipping.order.channel === 'shopify'}<label class="block text-sm"><span class="font-medium">Tracking link (optional)</span><input class="input w-full mt-1" bind:value={shipping.url} placeholder="https://" /></label>{/if}
        <div class="flex gap-2 justify-end pt-2">
          <button type="button" class="btn" onclick={() => (shipping = null)}>Cancel</button>
          <button type="submit" class="btn primary">{shipping.order.problem || left.length ? 'Ship it anyway' : 'Mark shipped'}</button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if open?.what === 'new'}<NewOrder list={skus} onclose={() => (open = null)} onsaved={() => { open = null; load(); }} />
{:else if open?.what === 'skus'}<OtherSkus start={open.start ?? null} list={skus} onclose={() => (open = null)} onsaved={saved} />
{:else if open?.what === 'make'}<Adjust file={open.line.make.file} order={open.order} line={open.line} onclose={() => (open = null)} onsaved={() => { open = null; load(); }} />
{:else if open?.what === 'steps'}<Steps onclose={() => (open = null)} onsaved={() => { open = null; load(); }} />
{:else if open?.what === 'file'}<OwnFile order={open.order} line={open.line} onclose={() => (open = null)} onsaved={() => { open = null; load(); }} />{/if}
