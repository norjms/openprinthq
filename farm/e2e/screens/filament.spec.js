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

/** The hub's part of the page: which rolls are sealed, and its labels. */
async function hub(page) {
  const sent = [];
  await page.route(/\/api\/mobile\/v1\/(spools|labels)/, (r) => {
    const q = r.request(), u = new URL(q.url());
    if (u.pathname.endsWith('/labels/file')) return r.fulfill({ path: __dirname + '/label.png', contentType: 'image/png' });
    if (q.method() !== 'GET') { sent.push([q.method(), u.pathname, q.postDataJSON()]); return r.fulfill({ json: u.pathname.endsWith('/address') ? { address: q.postDataJSON().address, own: 'https://hub.example.com' } : {} }); }
    if (u.pathname.endsWith('/labels/address')) return r.fulfill({ json: { address: 'https://hub.example.com', own: 'https://hub.example.com' } });
    if (u.pathname.endsWith('/labels/printers')) return r.fulfill({ json: { printers: [{ id: null, name: 'PDF', kind: 'pdf' }] } });
    return r.fulfill({ json: { spools: [{ id: 205, sealed: true }, { id: 201, sealed: false }] } });
  });
  return sent;
}

test('labels take any size, and their address can be chosen', async ({ page, context }) => {
  const sent = await hub(page);
  await open(page);
  await page.getByLabel('More for Bambu Lab PLA Basic White').click();
  await page.getByRole('menuitem', { name: 'Print label' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Label size').selectOption('own');
  await box.getByLabel('Width (mm)').fill('5');
  await expect(box.getByText('Each side is 12 to 210 mm.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Open the file' })).toBeDisabled();
  await box.getByLabel('Width (mm)').fill('50');
  await expect(box.getByRole('img')).toBeVisible();
  await box.getByLabel('The code leads to').fill('https://prints.example.com');
  await box.getByRole('button', { name: 'Use this address' }).click();
  expect(sent).toEqual([['PUT', '/api/mobile/v1/labels/address', { address: 'https://prints.example.com' }]]);
  await expect(box.getByRole('button', { name: 'Use this address' })).toHaveCount(0);
  await shot(page, 'labels');
  await box.getByLabel('File').selectOption('png');
  await context.route(/labels\/file/, (r) => r.fulfill({ body: 'ok', contentType: 'text/plain' }));
  const [file] = await Promise.all([context.waitForEvent('page'), box.getByRole('button', { name: 'Open the file' }).click()]);
  expect(file.url()).toContain('targets=spool:201&format=png_50x30&copies=1');
});

test('a sealed roll says so, and can be opened', async ({ page }) => {
  const sent = await hub(page);
  await open(page);
  await expect(row(page, 'Prusament PETG, Jungle green')).toContainText('Sealed');
  await page.getByLabel('More for Prusament PETG Jungle green').click();
  await page.getByRole('menuitem', { name: 'I opened this roll' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/api/mobile/v1/spools/205/open', { opened: true }]]);
});

test('a used-up spool goes to the archive by itself, when asked', async ({ page }) => {
  const sent = [];
  let rule = { spool_archive: false, spool_archive_g: 5 };
  await page.route('**/api/farm/settings', (r) => {
    if (r.request().method() === 'PUT') { sent.push(r.request().postDataJSON()); rule = { ...rule, ...sent.at(-1) }; }
    return r.fulfill({ json: rule });
  });
  await open(page);
  await expect(page.getByLabel(/Archive a spool by itself/)).not.toBeChecked();
  await page.getByLabel(/Archive a spool by itself/).check();
  await page.getByLabel('Grams left at which a spool is archived').fill('12');
  await page.getByLabel('Grams left at which a spool is archived').press('Tab');
  await expect.poll(() => sent).toEqual([{ spool_archive: true }, { spool_archive_g: 12 }]);
  await shot(page, 'archive-rule');
});

test('storage locations are added, changed and deleted', async ({ page }) => {
  const sent = await open(page, '/locations');
  await expect(row(page, 'Dry box 1')).toContainText('LDRYBX1');
  await shot(page, 'locations');
  await page.getByRole('button', { name: 'Add location' }).first().click();
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box).toContainText('Give it a name.');
  await box.getByLabel('Name').fill('  Dry box 2 ');
  await box.getByLabel('Kind').selectOption('drybox');
  await box.getByLabel('Inside').selectOption('Dry cabinet');
  await shot(page, 'location-add');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/locations', { name: 'Dry box 2', kind: 'drybox', parent_id: 50, note: null }]);
  await page.getByRole('button', { name: 'Edit Dry box 1' }).click();
  await page.getByRole('dialog').getByLabel('Inside').selectOption('');
  await page.getByRole('dialog').getByLabel('Name').press('Enter');
  await expect.poll(() => sent.at(-1)).toEqual(['PATCH', '/inventory/locations/51', { name: 'Dry box 1', kind: 'drybox', parent_id: null, note: null }]);
  await page.getByRole('button', { name: 'Delete Dry cabinet' }).click();
  await expect(page.getByRole('dialog')).toContainText('Move them to another location first');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Delete Dry box 1' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => sent.at(-1).slice(0, 2)).toEqual(['DELETE', '/inventory/locations/51']);
  await page.getByRole('button', { name: 'Remove them' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent.at(-1).slice(0, 2)).toEqual(['DELETE', '/inventory/locations/70']);
});

test('the labels of a printer\'s slots', async ({ page, context }) => {
  await hub(page);
  await open(page, '/locations');
  await page.getByRole('button', { name: 'Print the slot labels of H2D-01' }).click();
  await context.route(/labels\/file/, (r) => r.fulfill({ body: 'ok', contentType: 'text/plain' }));
  const [file] = await Promise.all([context.waitForEvent('page'), page.getByRole('dialog').getByRole('button', { name: 'Open the file' }).click()]);
  expect(file.url()).toContain('targets=location:61,location:62&');
});

test('spools are put in a storage location, and out of their printer', async ({ page }) => {
  await page.route(/inventory\/assignments$/, (r) => r.fulfill({ json: [{ spool_id: 203, printer_id: 1, ams_id: 0, tray_id: 1 }] }));
  const sent = await open(page);
  await page.getByRole('button', { name: 'More for Prusament PLA Galaxy Orange' }).click();
  await page.getByRole('menuitem', { name: 'Put in a storage location' }).click();
  const box = page.getByRole('dialog');
  await expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
  await box.getByLabel('Location').selectOption('Dry cabinet');
  await expect(box.getByRole('checkbox')).toBeChecked();
  await shot(page, 'put-away');
  await box.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.map(([m, to, b]) => [m, to, b])).toEqual([['POST', '/inventory/spools/bulk-update', { ids: [203], update: { storage_location: 'Dry cabinet' } }], ['DELETE', '/inventory/assignments/1/0/1', null]]);
  await page.getByLabel('Select Bambu Lab PLA Basic Black').check();
  await page.getByLabel('Select Bambu Lab PLA Basic White').check();
  await page.getByTestId('picked').getByRole('button', { name: 'Put in storage' }).click();
  await page.getByRole('dialog').getByLabel('Location').selectOption({ label: '\u2003Dry box 1' });
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', '/inventory/spools/bulk-update', { ids: [200, 201], update: { storage_location: 'Dry box 1' } }]);
  await expect(page.getByTestId('picked')).toHaveCount(0);
});

/** One spool that is in a slot of a printer. */
async function loaded(page, spool_id, slots = [[1, 0, 1]]) {
  await page.route(/inventory\/assignments$/, (r) => r.fulfill({ json: slots.map(([printer_id, ams_id, tray_id]) => ({ spool_id, printer_id, ams_id, tray_id })) }));
}

test('Remove asks where the spool goes, and Cancel changes nothing', async ({ page }) => {
  await loaded(page, 205);
  const sent = await open(page), box = page.getByRole('dialog'), out = page.getByRole('button', { name: /^Remove from H2D-01, / });
  await expect(out).toHaveText('Remove');
  await shot(page, 'remove-row');
  await out.click();
  await expect(box.getByLabel('Where does it go?')).toHaveValue('Shelf 2'); // where it is kept
  await shot(page, 'remove-kept');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(box).toHaveCount(0);
  expect(sent).toEqual([]);
  await out.click();
  await box.getByLabel('Where does it go?').selectOption({ label: '\u2003Dry box 1' });
  await shot(page, 'remove');
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/inventory/spools/bulk-update', { ids: [205], update: { storage_location: 'Dry box 1' } }], ['DELETE', '/inventory/assignments/1/0/1', null]]);
  await expect(page.getByRole('status')).toContainText('and in Dry box 1');
});

test('a spool that keeps its place only leaves the printer, every slot of it', async ({ page }) => {
  await loaded(page, 205, [[1, 0, 1], [1, 0, 2]]);
  const sent = await open(page), box = page.getByRole('dialog');
  await page.getByRole('button', { name: /^Remove from H2D-01, AMS A2/ }).click();
  await expect(box).toContainText('It is also listed in H2D-01, AMS A3');
  await expect(box.getByLabel('Where does it go?')).toHaveValue('Shelf 2');
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent.map(([m, to]) => [m, to])).toEqual([['DELETE', '/inventory/assignments/1/0/1'], ['DELETE', '/inventory/assignments/1/0/2']]);
});

test('a Remove that stops halfway says what was done', async ({ page }) => {
  await loaded(page, 205);
  const sent = await open(page), box = page.getByRole('dialog');
  let place = 500;
  await page.route(/inventory\/spools\/bulk-update$/, (r) => (place === 200 ? r.fallback() : r.fulfill({ status: 500, json: { detail: 'Spoolman did not answer.' } })));
  await page.route(/inventory\/assignments\/1\/0\/1$/, (r) => r.fulfill({ status: 500, json: { detail: 'The slot is busy.' } }));
  await page.getByRole('button', { name: /^Remove from H2D-01, / }).click();
  await box.getByLabel('Where does it go?').selectOption('Dry cabinet');
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect(box.getByRole('alert')).toContainText('the spool was not removed');
  expect(sent).toEqual([]);
  place = 200;
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect(box.getByRole('alert')).toContainText('The location is Dry cabinet now, but the spool is still listed in H2D-01');
  await shot(page, 'remove-halfway');
});

test('a spool without a storage location: someone picks one, or none', async ({ page }) => {
  await loaded(page, 205);
  const sent = await open(page), box = page.getByRole('dialog');
  await page.route(/inventory\/spools\?/, async (r) => { const a = await r.fetch(), d = await a.json(); return r.fulfill({ json: d.map((s) => (s.id === 205 ? { ...s, location: null, storage_location: null } : s)) }); });
  await page.reload();
  await page.getByRole('button', { name: /^Remove from H2D-01, / }).click();
  await expect(box.getByLabel('Where does it go?')).toContainText('Choose one');
  await expect(box.getByRole('button', { name: 'Remove' })).toBeDisabled();
  await shot(page, 'remove-choose');
  await box.getByLabel('Where does it go?').selectOption({ label: 'No storage location' });
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent.map(([m, to]) => [m, to])).toEqual([['DELETE', '/inventory/assignments/1/0/1']]);
});

test('the printed list is alone on the paper', async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { window.printed = true; }; });
  await page.goto(at(''), { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Print list' }).click();
  await expect.poll(() => page.evaluate(() => window.printed)).toBe(true);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.paper tbody tr').first()).toBeVisible();
  await expect(page.locator('.ah-sidebar')).toBeHidden();
  await expect(page.locator('.ah-header')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Print list' })).toBeHidden();
  if (SHOTS) await page.pdf({ path: `${SHOTS}/filament-list.pdf`, format: 'Letter' });
});
