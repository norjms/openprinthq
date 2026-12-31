// Orders: what the buyer typed, sets, other SKUs, orders in no store. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR || '';
const shot = async (page, name, info) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }); };
const line = (x) => ({ options: [], parts: null, file_id: null, farm_job_ids: [], farm_error: null, product_id: 1, variant_id: null, model_id: 1, qty: 1, ...x });
const order = (x) => ({ channel: 'etsy', store: 'Etsy', status: 'processing', currency: 'USD', is_test: false, consumed: false, placed_at: new Date(Date.now() - 7200e3).toISOString(), store_url: null, print: null, note: null, ...x });
const ORDERS = [
  order({ id: 1, number: '3301', customer: 'Example Buyer', total: 24, note: 'It is a gift', lines: [line({ id: 11, name: 'Door sign', sku: 'SIGN', options: [{ name: 'Color', value: 'Blue' }, { name: 'Personalization', value: 'The Millers' }] })] }),
  order({ id: 2, number: '1002', customer: 'Second Buyer', total: 40, channel: 'woo', store: 'WooCommerce', lines: [line({ id: 21, name: 'Desk set', sku: 'DESK-SET', product_id: null, model_id: null, parts: [{ sku: 'PEN', title: 'Pen holder', color: 'White', qty: 1, model_id: 3 }, { sku: 'CLIP', title: 'Cable clip', color: null, qty: 4, model_id: 4 }] })] }),
  order({ id: 3, number: '1003', customer: 'Third Buyer', total: 9, channel: 'woo', store: 'WooCommerce', lines: [line({ id: 31, name: 'Hook', sku: 'HOOK-OLD', product_id: null, model_id: null })] }),
  order({ id: 4, number: 'H-1001', customer: 'Market Buyer', total: 12, channel: 'hub', store: 'Made here', status: 'on-hold', lines: [line({ id: 41, name: 'Planter', sku: 'PLANTER' })] })];
const SKUS = [{ sku: 'HOOK', title: 'Wall hook', color: null, product_id: 5, variant_id: null }, { sku: 'HOOK-RED', title: 'Wall hook', color: 'Red', product_id: 5, variant_id: 9 }];

async function hub(page) {
  const sent = [];
  const note = (r) => sent.push([r.request().method(), new URL(r.request().url()).pathname, r.request().postDataJSON()]);
  await page.route('**/api/orders', (r) => { if (r.request().method() === 'POST') { note(r); return r.fulfill({ json: { order_id: 9, number: 'H-1002' } }); } return r.fulfill({ json: ORDERS }); });
  await page.route('**/api/orders/*/*', (r) => { note(r); return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/orders/*/lines/*/file', (r) => { note(r); return r.fulfill({ json: { id: 11 } }); });
  await page.route('**/api/orders/print-files', (r) => r.fulfill({ json: [{ id: 77, name: 'sign-millers.gcode.3mf' }, { id: 76, name: 'planter.gcode.3mf' }] }));
  await page.route('**/api/skus', (r) => r.fulfill({ json: SKUS }));
  await page.route('**/api/sku-aliases', (r) => { if (r.request().method() === 'POST') { note(r); return r.fulfill({ json: { id: 1, orders_fixed: 1 } }); } return r.fulfill({ json: [] }); });
  await page.goto('/orders');
  return sent;
}

test('what the buyer typed, a set, and a file of its own', async ({ page }, info) => {
  const sent = await hub(page);
  await expect(page.getByTestId('order-3301')).toContainText('The Millers');
  await expect(page.getByTestId('order-1002')).toContainText('Prints 1 x Pen holder (White), 4 x Cable clip');
  await shot(page, 'orders', info);
  await page.getByRole('button', { name: 'Give it its own file' }).click();
  await page.getByLabel('Search your sliced files').fill('sign');
  await page.getByLabel('sign-millers.gcode.3mf').check();
  await page.getByRole('button', { name: 'Use this file' }).click();
  await expect.poll(() => sent).toContainEqual(['PUT', '/api/orders/1/lines/11/file', { file_id: 77 }]);
});

test('an unknown SKU is explained from its order', async ({ page }, info) => {
  const sent = await hub(page);
  await page.getByRole('button', { name: 'Say what it is' }).click();
  await expect(page.getByLabel('SKU in the store')).toHaveValue('HOOK-OLD');
  await page.getByLabel('Product 1', { exact: true }).fill('HOOK-RED');
  await expect(page.getByTestId('sku-form')).toContainText('Wall hook, Red');
  await shot(page, 'other-skus', info);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent).toContainEqual(['POST', '/api/sku-aliases', { sku: 'HOOK-OLD', note: null, items: [{ sku: 'HOOK-RED', qty: 1 }] }]);
});

test('an order in no store', async ({ page }, info) => {
  const sent = await hub(page);
  await page.getByTestId('order-H-1001').getByRole('button', { name: 'Paid' }).click();
  await expect.poll(() => sent).toContainEqual(['POST', '/api/orders/4/status', { status: 'processing' }]);
  await page.getByRole('button', { name: 'New order' }).click();
  await page.getByLabel('First name').fill('Ann');
  await page.getByLabel('Item 1', { exact: true }).fill('HOOK');
  await page.getByLabel('Text for item 1').fill('Hello');
  await shot(page, 'new-order', info);
  await page.getByRole('button', { name: 'Make the order' }).click();
  await expect.poll(() => sent.find((x) => x[1] === '/api/orders')?.[2].lines).toEqual([{ sku: 'HOOK', quantity: 1, options: [{ name: 'Text', value: 'Hello' }] }]);
});

test('steps before shipping: ticked off, something wrong, and asked about when it ships', async ({ page }, info) => {
  const steps = (done) => [{ id: 'a1', name: 'Check the prints', done, by: done ? 'Robin' : null, at: done ? new Date().toISOString() : null }, { id: 'b2', name: 'Pack', done: false, by: null, at: null }];
  const sent = [], note = (r) => sent.push([r.request().method(), new URL(r.request().url()).pathname, r.request().postDataJSON()]);
  await page.route('**/api/orders', (r) => r.fulfill({ json: ORDERS.map((o, i) => ({ ...o, steps: i === 3 ? [] : steps(i === 0), problem: i === 1 ? 'The pen holder has a crack' : null })) }));
  await page.route('**/api/orders/**', (r) => { note(r); return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/order-steps', (r) => { if (r.request().method() === 'PUT') note(r); return r.fulfill({ json: r.request().method() === 'PUT' ? [{ id: 'a1', name: 'Pack' }] : [] }); });
  await page.goto('/orders');
  const first = page.getByTestId('steps-3301');
  await expect(first.getByLabel('Check the prints')).toBeChecked();
  await shot(page, 'order-steps', info);
  await first.getByLabel('Pack').click();
  await expect.poll(() => sent).toContainEqual(['POST', '/api/orders/1/steps/b2', { done: true }]);
  await first.getByRole('button', { name: 'Something is wrong' }).click();
  await first.getByLabel('What is wrong with order 3301').fill('Wrong color');
  await first.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent).toContainEqual(['PUT', '/api/orders/1/problem', { text: 'Wrong color' }]);
  await page.getByTestId('order-1002').getByRole('button', { name: 'Mark shipped' }).click();
  await expect(page.getByTestId('not-ready')).toContainText('The pen holder has a crack Still to do: Check the prints, Pack.');
  await expect(page.getByRole('button', { name: 'Ship it anyway' })).toBeVisible();
  await shot(page, 'order-not-ready', info);
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await page.getByRole('button', { name: 'Steps', exact: true }).click();
  await page.getByRole('button', { name: 'Use check, clean up, pack' }).click();
  await page.getByRole('button', { name: 'Remove step 2' }).click();
  await page.getByRole('button', { name: 'Move step 2 up' }).click();
  await shot(page, 'steps-window', info);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent).toContainEqual(['PUT', '/api/order-steps', { steps: [{ id: null, name: 'Pack' }, { id: null, name: 'Check the prints' }] }]);
});

test('an item from an instant quote leads to its quote', async ({ page }, info) => {
  const item = (id, quote, status) => line({ id, name: 'Custom print: bracket.stl', sku: 'CUSTOM-PRINT', product_id: null, model_id: null, quote: { id: quote, status, filename: 'bracket.stl', material: 'PETG', colour: 'Black' } });
  const orders = [order({ id: 7, number: '2101', customer: 'Quote Buyer', total: 28, channel: 'woo', store: 'WooCommerce', lines: [item(71, 5, 'ordered')] }), order({ id: 8, number: '2090', customer: 'Quote Buyer', total: 28, status: 'completed', channel: 'woo', store: 'WooCommerce', lines: [item(81, 4, 'approved')] })];
  const quote = (id, status, number) => ({ id, status, filename: 'bracket.stl', previews: [], order: { number, customer: 'Quote Buyer' }, quantity: 2, material: 'PETG', colour: 'Black', printer: 'H3C', size_mm: [40, 30, 20], breakdown: { grams: 20 }, time_s: 3600, bytes: 1000, total: 28, created_at: new Date().toISOString() });
  await page.route('**/api/orders', (r) => r.fulfill({ json: orders }));
  await page.route('**/api/quotes', (r) => r.fulfill({ json: { waiting: [quote(5, 'ordered', '2101')], quotes: [quote(5, 'ordered', '2101'), quote(4, 'approved', '2090')] } }));
  await page.goto('/orders');
  await expect(page.getByTestId('order-2101')).toContainText('waits for your review');
  await expect(page.getByText('Unknown SKU')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Say what it is' })).toHaveCount(0);
  await shot(page, 'orders-quote', info);
  await page.getByRole('link', { name: 'Instant quote #5' }).click();
  await expect(page.getByRole('tab', { name: /To review/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.asked')).toContainText('bracket.stl');
  await page.goto('/quotes?quote=4');
  await expect(page.getByRole('tab', { name: 'All quotes' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.asked')).toContainText('#2090');
  await shot(page, 'quote-of-an-order', info);
});

test('an order goes to the printers from here, a refund shows, and a paid order made here can be canceled', async ({ page }, info) => {
  const sent = [];
  const mine = [
    order({ id: 1, number: '4001', customer: 'Example Buyer', total: 40, refunded: 10, due_at: '2027-01-05T23:00:00Z', lines: [line({ id: 11, name: 'Vase', sku: 'VASE' })] }),
    order({ id: 2, number: '4002', customer: 'Second Buyer', total: 20, print: { jobs: 1, by_status: { queued: 1 }, errors: ['no product in the hub has SKU X'] }, lines: [line({ id: 21, name: 'Hook', sku: 'HOOK', farm_job_ids: [5] }), line({ id: 22, name: 'Other', sku: 'X' })] }),
    order({ id: 3, number: 'H-1002', customer: 'Market Buyer', total: 12, channel: 'hub', store: 'Made here', lines: [line({ id: 31, name: 'Planter', sku: 'PLANTER', farm_job_ids: [6] })] }),
    order({ id: 4, number: '4004', customer: 'Fourth Buyer', total: 12, status: 'refunded', lines: [line({ id: 41, name: 'Planter', sku: 'PLANTER' })] })];
  await page.route('**/api/orders', (r) => r.fulfill({ json: mine }));
  await page.route('**/api/farm/settings', (r) => r.fulfill({ json: { order_routing: 'off' } }));
  await page.route('**/api/orders/*/*', (r) => { sent.push([new URL(r.request().url()).pathname, r.request().postDataJSON()]); return r.fulfill({ json: { jobs: 1, problems: [] } }); });
  await page.goto('/orders');
  await expect(page.getByTestId('by-hand')).toContainText('not sent to the printers by themselves');
  await expect(page.getByTestId('order-4001')).toContainText('$10.00 refunded');
  await expect(page.getByTestId('order-4001')).toContainText('due Jan 5');
  await expect(page.getByTestId('order-4002').getByRole('button', { name: 'Send the rest' })).toBeVisible();
  await expect(page.getByTestId('order-4002')).toContainText('no product in the hub has SKU X');
  await expect(page.getByTestId('order-4004')).not.toContainText('reserved');
  await shot(page, 'orders-send', info);
  await page.getByTestId('order-4001').getByRole('button', { name: 'Send to printers' }).click();
  await expect.poll(() => sent.map((x) => x[0])).toContain('/api/orders/1/send');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('order-H-1002').getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => sent).toContainEqual(['/api/orders/3/status', { status: 'cancelled' }]);
});

test('an item made for each buyer takes its own file, also when the buyer typed nothing', async ({ page }) => {
  await page.route('**/api/orders', (r) => r.fulfill({ json: [order({ id: 1, number: '5001', customer: 'Example Buyer', total: 9, lines: [line({ id: 11, name: 'Door sign', sku: 'SIGN', made_each: true }), line({ id: 12, name: 'Hook', sku: 'HOOK', made_each: false })] })] }));
  await page.route('**/api/orders/print-files', (r) => r.fulfill({ json: [{ id: 78, name: 'sign-plain.bgcode' }] }));
  await page.goto('/orders');
  await expect(page.getByRole('button', { name: 'Give it its own file' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Give it its own file' }).click();
  await expect(page.getByLabel('sign-plain.bgcode')).toBeVisible();
});
