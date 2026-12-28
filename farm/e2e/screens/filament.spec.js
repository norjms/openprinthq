// The Filament page: finding, sorting and picking spools, and what each change sends.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (p) => `http://127.0.0.1:${PORT + 1}${BASE}/app/filament${p}`;
const SHOTS = process.env.SHOTS_DIR || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/filament-${name}.png` }) : null);
test.use({ viewport: { width: 1440, height: 900 } });

async function open(page, path = '') {
  const sent = [];
  await page.route(/\/engine\/api\/v1\/(inventory|filament-matching)|\/api\/me\/prefs|\/api\/mobile\/v1\/filaments/, async (r) => {
    const q = r.request(), to = q.url().replace(/^.*?(\/engine\/api\/v1|\/api)/, '').replace('/engine/api/v1', '');
    if (to.includes('/filaments?q=')) return r.fulfill({ json: { filaments: [{ source: 'catalog', vendor: 'Polymaker', material: 'PLA', name: 'PolyTerra Charcoal Black', color_hex: '#2B2B2B', weight_g: 1000, spool_weight_g: 140 }] } });
    if (q.method() === 'GET') return r.fallback();
    sent.push([q.method(), to, q.postDataJSON()]);
    return r.fulfill({ json: to.includes('bulk') ? { updated: 1, errors: [] } : { id: 300 } });
  });
  await page.goto(at(path));
  return sent;
}
const row = (page, name) => page.getByRole('group', { name, exact: true });

test('search, sort and what a row says', async ({ page }) => {
  await open(page);
  await expect(row(page, 'Prusament ASA CF, Carbon')).toContainText('today');
  await expect(row(page, 'Bambu Lab PETG HF, Gray')).toContainText('Empty');
  await page.locator('[data-col=left]').click();
  await expect(page.locator('.list .row:not(.head)').first()).toContainText('PETG HF');
  await shot(page, 'page');
  await page.getByLabel('Search spools').fill('prusament garage');
  await expect(page.locator('.list .row:not(.head)')).toHaveCount(1);
});

test('several spools change at once, and only what was filled in', async ({ page }) => {
  const sent = await open(page);
  await page.getByLabel('Select Bambu Lab PLA Basic Black').check();
  await page.getByLabel('Select Bambu Lab PLA Basic White').check();
  await shot(page, 'picked');
  await page.getByTestId('picked').getByRole('button', { name: 'Change' }).click();
  await page.getByRole('dialog').getByLabel('Location').fill('Shelf 9');
  await shot(page, 'several');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/spools/bulk-update', { ids: [200, 201], update: { storage_location: 'Shelf 9' } }]);
});

test('weighed with the reel on', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'More for Prusament PLA Galaxy Orange' }).click();
  await shot(page, 'menu');
  await page.getByRole('menuitem', { name: 'Weigh with the reel on' }).click();
  await page.getByLabel('On the scale (g)').fill('640');
  await expect(page.getByRole('dialog')).toContainText('390 g of filament');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['PATCH', '/inventory/spools/203', { weight_used: 610 }]);
});

test('deleting asks, and offers the archive', async ({ page }) => {
  const sent = await open(page);
  await page.getByLabel('Select Siraya Tech TPU Flex Clear').check();
  await page.getByTestId('picked').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive instead' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/spools/bulk-archive', { ids: [206] }]);
  expect(sent.some(([, to]) => to.includes('delete'))).toBe(false);
});

test('a new spool from SpoolmanDB takes over the usual price', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'Add spool' }).click();
  await page.getByLabel('Find it in SpoolmanDB').fill('polyterra charcoal');
  await page.getByRole('button', { name: /PolyTerra Charcoal Black/ }).click();
  await shot(page, 'add');
  await page.getByRole('dialog').getByRole('button', { name: 'Add spool' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/spools', { material: 'PLA', brand: 'Polymaker', color_name: 'PolyTerra Charcoal Black', rgba: '2B2B2BFF', label_weight: 1000, core_weight: 140 }]);
});

test('a CSV file is shown before it is added', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'Import' }).click();
  await page.getByLabel('CSV file', { exact: true }).setInputFiles({ name: 'spools.csv', mimeType: 'text/csv', buffer: Buffer.from('material,brand,remaining\nPLA,eSun,400\n,eSun,100\n') });
  await expect(page.getByRole('dialog')).toContainText('no material');
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'Add 1 spool' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/inventory/spools', { material: 'PLA', brand: 'eSun', weight_used: 600 }]]);
});

test('one price for a maker and material', async ({ page }) => {
  const sent = await open(page, '/prices');
  await page.getByLabel('Price per kg for Bambu Lab PLA').fill('18.5');
  await shot(page, 'prices');
  await page.getByRole('button', { name: 'Set for 2 spools' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/spools/bulk-update', { ids: [200, 201], update: { cost_per_kg: 18.5 } }]);
});

test('a material that counts as another', async ({ page }) => {
  const sent = await open(page, '/same');
  await page.getByLabel('This material').fill('petg  cf lite');
  await page.getByLabel('This one').fill('petg');
  await shot(page, 'same');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['PUT', '/filament-matching/settings', { material_groups: { 'PLA TOUGH 2': 'PLA', 'PETG CF LITE': 'PETG' } }]);
});
