// A product's finished stock on its Edit details tab: the count, the lowest stock, and what is in the queue for it.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR || '';

test('finished stock', async ({ page }, info) => {
  const model = await (await page.request.get('/api/models/1')).json();
  model.product ||= { id: 1, sku: 'GEAR', title: 'Gear housing', price: 12, target_buffer: 2, stock_cap: 10, color_mode: 'options', variants: [], filaments: [], parts: [], stores: [], woo_stock_pushed: {} };
  await page.route('**/api/models/1', (r) => r.fulfill({ json: model }));
  const rows = [
    { variant_id: 1, sku: 'X-RED', color_name: 'Red', color_hex: '#d2302c', count: 2, minimum: 4, coming: 2, declined: false, problem: null },
    { variant_id: 2, sku: 'X-BLU', color_name: 'Blue', color_hex: '#1f5fd0', count: 5, minimum: 0, coming: 0, declined: false, problem: null }
  ];
  const put = [];
  await page.route('**/api/products/*/shelf', (r) => {
    if (r.request().method() === 'PUT') { put.push(r.request().postDataJSON()); return r.fulfill({ json: { rows: [rows[0], { ...rows[1], minimum: 6 }] } }); }
    return r.fulfill({ json: { rows } });
  });
  await page.goto('/models/1?tab=listing');
  const box = page.getByTestId('shelf');
  await expect(box).toContainText('2 more in the print queue');
  await expect(box.getByRole('button', { name: 'Save stock' })).toBeDisabled();
  await box.getByLabel('Lowest stock: Blue').fill('6');
  if (SHOTS) { await box.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/finished-stock-${info.project.name}.png` }); }
  await box.getByRole('button', { name: 'Save stock' }).click();
  await expect.poll(() => put).toEqual([{ rows: [{ variant_id: 2, minimum: 6 }] }]);
  await expect(box.getByRole('button', { name: 'Save stock' })).toBeDisabled();
});
