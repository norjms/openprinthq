// Reports: grams per filament, use by color, tags on prints, license costs; Quotes: the price calculator. The hub's
// answers are stood in for.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR || '';
const shot = async (page, name, info) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }); };

const white = { type: 'PLA', color: 'ffffff', name: 'Bambu PLA Basic' }, blue = { type: 'PETG', color: '1f6fd6', name: 'Push Plastic PETG' };
const at = new Date(Date.now() - 5 * 3600e3).toISOString();
const PRINTS = () => ({ days: 30, more: 0,
  prints: [
    { id: 1, name: 'Gear housing', status: 'completed', printer: 'H2D', model_id: 1, model: 'Gear housing', at, hours: 6.1, g: 212, measured: true, cost: 7.42, orders: ['1001'], tags: ['Market day'], filaments: [{ ...white, g: 160 }, { ...blue, g: 52 }] },
    { id: 2, name: 'Planter', status: 'failed', printer: 'Voron', model_id: null, model: null, at, hours: 1.4, g: 41, measured: false, cost: 1.52, orders: [], tags: [], filaments: [{ ...blue, g: 41 }] }],
  colors: [{ ...white, jobs: 1, g: 160, failed_g: 0, cost: 3.2 }, { ...blue, jobs: 2, g: 93, failed_g: 41, cost: 2.6 }],
  tags: [{ tag: 'Market day', jobs: 1, ok: 1, g: 212, hours: 6.1, cost: 7.42 }] });

test('finished prints say their grams per filament and take tags', async ({ page }, info) => {
  const sent = [];
  await page.route('**/api/reports/prints?*', (r) => { const d = PRINTS(); if (sent.length) d.prints[1].tags = ['Test']; return r.fulfill({ json: d }); });
  await page.route('**/api/farm/jobs/tags', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { changed: 1 } }); });
  await page.goto('/reports');
  await page.getByRole('tab', { name: 'Finished prints' }).click();
  const list = page.getByTestId('finished-prints');
  await expect(list).toContainText('Bambu PLA Basic 160 g');
  await expect(list).toContainText('Push Plastic PETG 52 g');
  await list.getByRole('checkbox', { name: 'Pick Planter' }).check();
  await list.getByLabel('Tag for the picked prints').fill('Test');
  await shot(page, 'finished-prints', info);
  await list.getByRole('button', { name: 'Add tag' }).click();
  await expect(list.getByRole('button', { name: 'Take the tag Test off' })).toBeVisible();
  expect(sent).toEqual([{ jobs: [2], add: ['Test'] }]);
  await page.getByTestId('tag-report').getByRole('button', { name: 'Market day' }).click();
  await expect(list).not.toContainText('Planter');
});

test('filament by color', async ({ page }, info) => {
  await page.route('**/api/reports/prints?*', (r) => r.fulfill({ json: PRINTS() }));
  await page.goto('/reports');
  await page.getByRole('tab', { name: 'Filament use' }).click();
  await expect(page.getByTestId('color-use')).toContainText('#1F6FD6');
  await shot(page, 'color-use', info);
});

test('what licenses cost', async ({ page }, info) => {
  await page.route('**/api/reports/profit?*', async (r) => {
    const d = await (await r.fetch()).json();
    await r.fulfill({ json: { ...d, totals: { ...d.totals, license_cost: 10 }, licenses: [{ designer_id: 4, designer: 'Example Designs', licenses: 'Commercial tier', priced: true, cost: 10, units: 6, revenue: 90, profit: 61.2, left: 51.2 },
      { designer_id: 5, designer: 'Another Maker', licenses: 'Written permission', priced: false, cost: 0, units: 0, revenue: 0, profit: 0, left: 0 }] } });
  });
  await page.goto('/reports');
  await page.getByRole('tab', { name: 'Profit' }).click();
  await expect(page.getByText('Profit after licenses')).toBeVisible();
  await expect(page.getByTestId('license-costs')).toContainText('$51.20');
  await page.getByTestId('license-costs').scrollIntoViewIfNeeded();
  await shot(page, 'license-costs', info);
});

test('the price of a file', async ({ page }, info) => {
  const base = { id: 9, filename: 'bracket.stl', error: null, size_mm: [80, 42, 30], time_s: 7200, printer: 'H2D', previews: [], markup: 2.5, setup_fee: 3, minimum: 10 };
  await page.route('**/api/quotes/calculate', (r) => r.fulfill({ json: { ...base, status: 'slicing', materials: [] } }));
  await page.route('**/api/quotes/calculate/9', (r) => r.fulfill({ json: { ...base, status: 'ready', materials: [
    { label: 'PLA', material: 'PLA', price_per_kg: 20, grams: 42, material_cost: 0.84, machine_cost: 1 },
    { label: 'PETG', material: 'PETG', price_per_kg: 30, grams: 43, material_cost: 1.29, machine_cost: 1 }] } }));
  await page.goto('/quotes?view=calculator');
  await page.getByLabel('Model file').setInputFiles({ name: 'bracket.stl', mimeType: 'model/stl', buffer: Buffer.from('solid x\nendsolid x\n') });
  const row = page.getByRole('row', { name: /^PLA/ });
  await expect(row).toContainText('$10.00');            // 1.84 x 2.5 + 3 is below the lowest price
  await expect(row).toContainText('the lowest you take');
  await page.getByLabel('Pieces').fill('10');
  await expect(row).toContainText('$49.00');
  await expect(row).toContainText('$30.60');
  await shot(page, 'price-calculator', info);
});

test('what sells is a heat map, by tag, category or color', async ({ page }, info) => {
  const columns = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10)), asked = [];
  const row = (name, k) => { const cells = columns.map((_, i) => ((i * k) % 7 < 3 ? (i * k) % 5 : 0)); return { name, cells, units: cells.reduce((a, b) => a + b, 0) }; };
  await page.route('**/api/reports/orders?*', (r) => { const by = new URL(r.request().url()).searchParams.get('by'); asked.push(by);
    return r.fulfill({ json: { days: 30, by, step: 'day', columns, rows: by === 'color' ? [] : by === 'category' ? [row('Home office', 3)] : ['organizer', 'desk', 'gift', 'planter', 'printer parts', 'vase'].map((n, i) => row(n, i + 1)), more: 0, total: 61, orders: 44, without: 2 } }); });
  await page.goto('/reports');
  await page.getByRole('tab', { name: 'What sells' }).click();
  const heat = page.getByTestId('order-heat');
  await expect(heat.getByRole('row', { name: /organizer/ })).toBeVisible();
  await expect(heat.getByTitle('organizer, Nov 3: 2 units')).toHaveText('2');
  await expect(heat).toContainText('61 units in 44 paid orders');
  await shot(page, 'what-sells', info);
  await heat.getByLabel('By').selectOption('category');
  await expect(heat.getByRole('row', { name: /Home office/ })).toBeVisible();
  await heat.getByLabel('By').selectOption('color');
  await expect(heat).toContainText('None of the 61 units sold in this period has a color.');
  expect(asked).toEqual(['tag', 'category', 'color']);
});
