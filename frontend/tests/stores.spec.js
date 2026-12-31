// Connections and Orders for a store: how orders come in, the WordPress add-on, and orders of a store that is gone.
// The hub's answers are stood in for.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR || '';
const shot = async (page, name, info) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }); };
const conn = (kind, label, x = {}) => ({ kind, label, help: `About ${label}.`, enabled: true, config: { url: 'https://shop.example.com', verify_tls: true }, secrets: { key: true, secret: true, webhook_secret: false },
  last_test_ok: true, last_test_msg: 'connected', last_test_at: new Date().toISOString(), ...x });

async function hub(page, notices) {
  const sent = [];
  await page.route('**/api/connections', (r) => r.fulfill({ json: [conn('woo', 'WooCommerce store'), conn('shopify', 'Shopify store', { config: { shop: null, location_id: null }, missing: true, last_test_ok: null, last_test_at: null }),
    conn('etsy', 'Etsy shop', { config: { taxonomy_id: '', shipping_profile_id: '', return_policy_id: '', readiness_state_id: '', who_made: '', when_made: '' }, secrets: { keystring: true, shared_secret: true, webhook_secret: false } })] }));
  await page.route('**/api/ai/order', (r) => r.fulfill({ json: { order: [] } }));
  await page.route('**/api/stores', (r) => r.fulfill({ json: { connected: ['woo', 'etsy'], labels: {}, notices } }));
  await page.route('**/api/stores/etsy', (r) => r.fulfill({ json: { configured: true, connected: true, shop: { shop_name: 'Example Shop' }, redirect_uri: 'https://hub.example/oauth/etsy/callback', webhook_url: 'https://hub.example/hooks/etsy/second-shop',
    options: { categories: [{ id: 5, name: 'Home & Living' }, { id: 6, name: 'Home & Living > Home Decor > Vases' }], shipping_profiles: [{ id: 1, name: 'Standard' }], return_policies: [], readiness_states: [{ id: 2, name: 'made_to_order: 1-3 days' }] } } }));
  await page.route('**/api/stores/woo/connector', (r) => { sent.push('connector'); return r.fulfill({ json: { filename: 'artisan-hub-connector.php', content: '<?php' } }); });
  await page.goto('/connections');
  return sent;
}

test('the WooCommerce card says how to get orders at once, and has the add-on', async ({ page }, info) => {
  const sent = await hub(page, { woo: false, shopify: false, etsy: false });
  await expect(page.getByText('Orders come in with a check every ten minutes.')).toHaveCount(1);
  await shot(page, 'connections-stores', info);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'WordPress add-on' }).click();
  expect((await file).suggestedFilename()).toBe('artisan-hub-connector.php');
  expect(sent).toEqual(['connector']);
});

test('nothing is said about notices that are on, and an Etsy category is picked by name', async ({ page }, info) => {
  await hub(page, { woo: true, shopify: true, etsy: true });
  await expect(page.getByRole('button', { name: 'WordPress add-on' })).toBeVisible();
  await expect(page.getByText('Orders come in with a check every ten minutes.')).toHaveCount(0);
  await page.locator('.panel', { hasText: 'Etsy shop' }).getByRole('button', { name: 'Edit' }).click();
  const box = page.getByRole('dialog', { name: 'Etsy shop connection' });
  await expect(box).toContainText('https://hub.example/hooks/etsy/second-shop');
  await box.getByLabel('Etsy category').fill('6');
  await expect(box).toContainText('Home & Living > Home Decor > Vases');
  await shot(page, 'connections-etsy', info);
});

test('an open order of a store that is gone is finished here', async ({ page }, info) => {
  const sent = [];
  const order = (x) => ({ id: 1, number: '2001', customer: 'Example Buyer', total: 24, channel: 'woo', store: 'WooCommerce', store_gone: true, status: 'processing', currency: 'USD', is_test: false, consumed: false,
    placed_at: new Date().toISOString(), store_url: null, print: null, note: null, lines: [{ id: 11, name: 'Vase', sku: 'VASE', qty: 1, options: [], parts: null, file_id: null, farm_job_ids: [], farm_error: null, product_id: 1, variant_id: null, model_id: 1 }], ...x });
  await page.route('**/api/orders', (r) => r.fulfill({ json: [order(), order({ id: 2, number: '2002', store_gone: false })] }));
  await page.route('**/api/orders/*/*', (r) => { sent.push([new URL(r.request().url()).pathname, r.request().postDataJSON()]); return r.fulfill({ json: { ok: true } }); });
  await page.goto('/orders');
  const gone = page.getByTestId('order-2001');
  await expect(gone).toContainText('no longer connected');
  await expect(page.getByTestId('order-2002').getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await gone.getByRole('button', { name: 'Mark shipped' }).click();
  await expect(page.getByRole('dialog', { name: 'Mark order shipped' })).toContainText('the store and the customer are not told');
  await shot(page, 'orders-store-gone', info);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  page.once('dialog', (d) => d.accept());
  await gone.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => sent).toContainEqual(['/api/orders/1/status', { status: 'cancelled' }]);
});

test('a product says why a store refused it, in the currency of the shop, and asks before Etsy charges', async ({ page }, info) => {
  const sent = [];
  await page.route('**/api/me', async (r) => { const d = await (await r.fetch()).json(); return r.fulfill({ json: { ...d, currency: 'EUR' } }); });
  const list = await (await page.request.get('/api/models?per=1')).json();
  const id = list.items[0].id;
  const on = (channel, label, x = {}) => ({ channel, label, enabled: true, connected: true, ext_id: '9', status: 'draft', error: null, stock: { p: 3 }, synced_at: new Date().toISOString(), ...x });
  await page.route(`**/api/models/${id}`, async (r) => {
    const d = await (await r.fetch()).json();
    d.product = { ...(d.product || {}), id: 1, sku: 'GEAR', title: 'Gear housing', price: 19.5, live: false, variants: [], filaments: [], parts: [],
      stores: [on('woo', 'WooCommerce', { error: 'Invalid parameter(s): sku (sku: The SKU is already in use)' }), on('shopify', 'Shopify', { status: 'unpublished' }), on('etsy', 'Etsy')] };
    return r.fulfill({ json: d });
  });
  await page.route('**/api/products/1/live', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { stores: ['etsy'] } }); });
  await page.goto(`/models/${id}`);
  await expect(page.getByText('€19.50').first()).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'The SKU is already in use' })).toBeVisible();
  await expect(page.getByText('not in the shop')).toBeVisible();
  await shot(page, 'product-refused', info);
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.getByRole('button', { name: 'Toggle live' }).click();
  expect(asked).toContain('listing fee');
  expect(sent).toEqual([]);
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Toggle live' }).click();
  await expect.poll(() => sent).toEqual([{ live: true }]);
});
