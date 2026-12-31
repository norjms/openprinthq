<script>
  import Card from './Card.svelte';
  import Amount from './Amount.svelte';
  import { kept, putRules } from './store.svelte.js';
  const st = $derived(kept.rules);
  async function route(v) {
    const ask = v === 'hub'
      ? 'Send paid orders to the farm from the hub?'
      : 'Stop sending orders to the farm? Order jobs are then queued by hand.';
    if (confirm(ask)) await putRules({ order_routing: v }, 'Order routing changed').catch(() => {});
  }
</script>

<Card id="store-orders" title="Store orders" about="How an order in your store becomes prints.">
  {#if st}
    <div class="ah-seg" role="group" aria-label="Who sends paid orders to the printers" style="align-self:flex-start">
      <button type="button" aria-pressed={st.order_routing === 'hub'} onclick={() => st.order_routing !== 'hub' && route('hub')}>Hub sends them</button>
      <button type="button" aria-pressed={st.order_routing === 'off'} onclick={() => st.order_routing !== 'off' && route('off')}>Queue by hand</button>
    </div>
    <p class="ah-muted">{st.order_routing === 'hub'
      ? 'Paid orders go to the farm from the hub (the approved print files). Canceled orders pull jobs that have not started. When every job has printed, the order in WooCommerce or Shopify gets a private note.'
      : 'Orders are not sent to the farm by themselves: press Send to printers on the Orders page, or queue their prints by hand.'}</p>
    <Amount before="Orders should ship within" after="days" min={1} max={60} value={st.ship_within_days} onsave={(n) => putRules({ ship_within_days: n })} />
    <p class="ah-muted">Counted from when the order was placed. That is its due date, unless you set another on the order.</p>
    <Amount before="If an order print fails, retry it" after="time(s) automatically" max={10} value={st.max_retries} onsave={(n) => putRules({ max_retries: n })} />
    <label class="ah-kv" style="justify-content:flex-start;gap:10px;cursor:pointer"><input type="checkbox" style="width:auto;flex:none" checked={st.route_test_orders} onchange={(e) => putRules({ route_test_orders: e.currentTarget.checked })} /> <span>Send test orders too</span></label>
  {/if}
</Card>
