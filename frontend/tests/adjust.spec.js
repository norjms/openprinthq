// A model's Files tab: an OpenSCAD script opens with its own settings beside the model in 3D, and the result is saved as
// an STL. The hub reads the script; OpenSCAD's part is stood in for with STLs it made earlier (tests/files).
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR || '';
const read = (n) => readFileSync(new URL(`./files/${n}`, import.meta.url));

test('an adjustable model', async ({ page }, info) => {
  const asked = [], kept = [];
  await page.request.post('/api/models/1/files', { multipart: { files: { name: 'name-plate.scad', mimeType: 'application/octet-stream', buffer: read('name-plate.scad') } } });
  await page.route('**/api/files/*/adjust', async (r) => {
    if (r.request().method() === 'POST') { kept.push(r.request().postDataJSON()); return r.fulfill({ json: { new: true, file: { id: 99, filename: 'Zoe.stl' } } }); }
    const d = await (await r.fetch()).json(); return r.fulfill({ json: { ...d, ready: true } });
  });
  await page.route('**/api/files/*/adjust/preview', (r) => { const { values } = r.request().postDataJSON(); asked.push(values);
    return values.name === 'bad' ? r.fulfill({ status: 422, json: { detail: 'OpenSCAD could not make this model.' } }) : r.fulfill({ contentType: 'model/stl', body: read(values.style === 'cut' ? 'cut.stl' : 'name-plate.stl') }); });
  await page.goto('/models/1');
  await page.getByRole('tab', { name: /^Files/ }).or(page.getByRole('button', { name: /^Files/ })).first().click();
  const row = page.getByRole('row', { name: /name-plate\.scad/ });
  await expect(row).toContainText('Adjustable');
  await row.getByRole('button', { name: 'Adjust' }).click();
  const box = page.getByRole('dialog', { name: 'Adjust name-plate' });
  await expect(box.getByTestId('adjust-state')).toHaveText('70 x 26 x 4.5 mm');
  await expect(box.getByRole('spinbutton', { name: 'Width in mm' })).toHaveValue('70');
  await box.getByRole('spinbutton', { name: 'Width in mm' }).fill('90');
  await box.getByLabel('Name on the plate').fill('Zoe');
  await box.getByLabel('Letters').selectOption('cut');
  await expect(box.getByTestId('adjust-state')).toHaveText('90 x 26 x 3 mm');
  expect(asked.at(-1)).toEqual({ width: 90, name: 'Zoe', style: 'cut' });
  await page.waitForTimeout(400);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/adjust-${info.project.name}.png` });
  await box.getByLabel('Name on the plate').fill('bad');
  await expect(box.getByTestId('adjust-state')).toHaveText('OpenSCAD could not make this model.');
  await box.getByLabel('Name on the plate').fill('Zoe');
  const chosen = [];
  await page.route('**/api/files/*/adjust/order-text', (r) => { chosen.push(r.request().postDataJSON()); return r.fulfill({ json: { order_text: 'name' } }); });
  await box.getByLabel("Customer's text on an order goes into").selectOption({ label: 'Name on the plate' });
  await expect.poll(() => chosen).toEqual([{ name: 'name' }]);
  await box.getByLabel('Name of the new file').fill('Zoe');
  await box.getByRole('button', { name: 'Save as a new STL' }).click();
  await expect(box).toBeHidden();
  expect(kept).toEqual([{ values: { width: 90, name: 'Zoe', style: 'cut' }, name: 'Zoe' }]);
});

test("a customer's text from an order", async ({ page }, info) => {
  await page.request.post('/api/models/1/files', { multipart: { files: { name: 'name-plate.scad', mimeType: 'application/octet-stream', buffer: read('name-plate.scad') } } });
  const files = (await (await page.request.get('/api/models/1')).json()).files_all, file = files.find((f) => f.filename === 'name-plate.scad');
  const sent = []; let made = null;
  const line = (id, text, problem = null) => ({ id, name: 'Door sign', sku: 'SIGN', qty: 1, product_id: 1, variant_id: null, model_id: 1, parts: null, file_id: null, farm_job_ids: [], farm_error: null,
    options: [{ name: 'Color', value: 'Blue' }, { name: 'Personalization', value: text }], make: { file: { id: file.id, filename: file.filename }, text, problem, made: id === 11 ? made : null } });
  const order = (id, number, l) => ({ id, number, customer: 'Example Buyer', total: 24, channel: 'etsy', store: 'Etsy', status: 'processing', currency: 'USD', is_test: false, consumed: false, placed_at: new Date().toISOString(), store_url: null, print: null, note: null, lines: [l] });
  await page.route('**/api/orders', (r) => r.fulfill({ json: [order(1, '3301', line(11, 'The Millers \u6f22')), order(2, '3302', line(21, 'Bartholomew and Jones', 'Name has room for 16 letters. This text has 21.'))] }));
  await page.route('**/api/files/*/adjust', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), ready: true, order_text: 'name' } }));
  await page.route('**/api/files/*/adjust/preview', (r) => r.fulfill({ contentType: 'model/stl', body: read('name-plate.stl') }));
  await page.route('**/api/files/*/adjust/letters', (r) => { const t = r.request().postDataJSON().values.name || ''; return r.fulfill({ json: { problem: t.includes('\u6f22') ? 'The font Liberation Sans has no \u6f22. An empty box is drawn there.' : null } }); });
  await page.route('**/api/orders/1/lines/11/make', (r) => { sent.push(r.request().postDataJSON()); made = { id: 99, filename: 'Order 3301 The Millers.stl', model_id: 1, download: '/api/files/99/download' }; return r.fulfill({ json: { new: true, file: { id: 99, filename: made.filename } } }); });
  await page.goto('/orders');
  await expect(page.getByTestId('order-3302')).toContainText('Text too long');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/order-make-list-${info.project.name}.png` });
  await page.getByTestId('order-3301').getByRole('button', { name: 'Make it', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Make it for order #3301' });
  await expect(box.getByLabel('Name on the plate')).toHaveValue('The Millers \u6f22');
  await expect(box.getByTestId('letters')).toContainText('has no');
  await expect(box.getByTestId('adjust-state')).toContainText('70 x 26 x 4.5 mm');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/order-make-${info.project.name}.png` });
  await box.getByLabel('Name on the plate').fill('Bartholomew and Jones');
  await expect(box.getByRole('alert').first()).toContainText('room for 16 letters');
  await expect(box.getByRole('button', { name: 'Save it on the order' })).toBeDisabled();
  await box.getByLabel('Name on the plate').fill('The Millers');
  await expect(box.getByTestId('letters')).toBeHidden();
  await box.getByRole('button', { name: 'Save it on the order' }).click();
  await expect(page.getByTestId('order-3301')).toContainText('Order 3301 The Millers.stl');
  await expect(page.getByTestId('order-3301')).toContainText('Then give this line its own file.');
  expect(sent).toEqual([{ values: { name: 'The Millers' } }]);
});
