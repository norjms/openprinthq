// Farm, Filament: Unlink takes a spool out of a printer's slot and asks where it goes. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';

const place = (id, name, code, children = []) => ({ id, name, code, kind: 'storage', parent_id: null, printer_id: null, children });
const PLACES = [place(1, 'Dry cabinet', 'LDRYCAB', [place(2, 'Dry box 1', 'LDRYBX1')]),
  { id: 9, name: 'H2D', code: 'LPR0001', kind: 'printer', printer_id: 1, children: [{ id: 10, name: 'H2D - AMS A slot 1', code: 'LSLOTA1', kind: 'ams_slot', printer_id: 1, children: [] }] }];
const spool = { id: 7, code: 'S7', vendor: 'Prusament', name: 'PETG Jungle green', material: 'PETG', color_hex: '#9BD1A8', remaining_g: 640, label_weight_g: 1000, archived: false,
  location: null, location_id: null, assigned: { printer: 'H2D', ams_id: 0, tray_id: 0, slot_label: 'AMS A slot 1' } };

async function open(page, over = {}, answer = {}) {
  const sent = [];
  let s = { ...spool, ...over };
  await page.route('**/api/farm', (r) => r.fulfill({ json: { printers: [{ name: 'H2D', online: true }], checks: [], queue: [], timeline: [], plates: [], history: [], maintenance: [] } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  await page.route('**/api/mobile/v1/locations', (r) => r.fulfill({ json: { locations: answer.places || PLACES } }));
  await page.route('**/api/mobile/v1/printers/H2D/loaded', (r) => r.fulfill({ json: { slots: [
    { ams_id: 0, tray_id: 0, label: 'AMS A slot 1', live: { tray_type: 'PETG', tray_color: '9BD1A8FF' } }, { ams_id: 0, tray_id: 1, label: 'AMS A slot 2', live: null }] } }));
  await page.route(/\/api\/mobile\/v1\/spools(\/|$)/, (r) => {
    const q = r.request(), what = new URL(q.url()).pathname.split('/spools')[1];
    if (q.method() === 'GET') return r.fulfill({ json: { source: 'farm', spools: [s] } });
    sent.push([q.method(), what, q.postDataJSON()]);
    const bad = answer[what]?.();
    if (bad) return r.fulfill({ status: 502, json: { detail: bad } });
    if (what.endsWith('/unassign')) s = { ...s, assigned: null };
    return r.fulfill({ json: s });
  });
  await page.goto('/farm?view=filament');
  await page.getByRole('button', { name: 'Unlink' }).click();
  return { sent, box: page.getByRole('dialog', { name: 'Unlink from H2D AMS A slot 1' }) };
}
const where = (box) => box.getByLabel('Where does it go?');

test('Unlink asks where the spool goes, and Cancel changes nothing', async ({ page }, info) => {
  const { sent, box } = await open(page);
  await expect(where(box).locator('option')).toHaveText(['Choose one', 'Dry cabinet', '\u2003Dry box 1', 'No storage location']);
  await expect(box.getByRole('button', { name: 'Unlink' })).toBeDisabled();
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(box).toHaveCount(0);
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'Unlink' }).click();
  await where(box).selectOption('LDRYBX1');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/unlink-${info.project.name}.png` });
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(page.getByText('S7 is out of H2D AMS A slot 1 and in Dry box 1')).toBeVisible();
  expect(sent).toEqual([['POST', '/7/move', { location_code: 'LDRYBX1' }], ['POST', '/7/unassign', {}]]);
  await expect(page.getByRole('button', { name: 'Unlink' })).toHaveCount(0);
});

test('the place a spool has is picked first, and can be cleared', async ({ page }) => {
  const { sent, box } = await open(page, { location: 'Dry cabinet', location_id: 1 });
  await expect(where(box)).toHaveValue('LDRYCAB');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Unlink' }).click();
  await where(box).selectOption({ label: 'No storage location' });
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(box).toHaveCount(0);
  expect(sent).toEqual([['PATCH', '/7', { location: '' }], ['POST', '/7/unassign', {}]]);
});

test('a place typed by hand stays, and without any places the spool only leaves', async ({ page }) => {
  const { sent, box } = await open(page, { location: 'Attic' });
  await expect(where(box).locator('option:checked')).toHaveText('Attic');
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(box).toHaveCount(0);
  expect(sent).toEqual([['POST', '/7/unassign', {}]]);
  const none = await open(page, {}, { places: [PLACES[1]] });
  await expect(none.box).toContainText('You have no storage locations yet');
  await none.box.getByRole('button', { name: 'Unlink' }).click();
  await expect(none.box).toHaveCount(0);
  expect(none.sent).toEqual([['POST', '/7/unassign', {}]]);
});

test('an Unlink that stops halfway says what was done', async ({ page }) => {
  let move = 'Spoolman did not answer.', free = 'The slot is busy.';
  const { sent, box } = await open(page, {}, { '/7/move': () => move, '/7/unassign': () => free });
  await where(box).selectOption('LDRYCAB');
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(box.getByRole('alert')).toContainText('the spool was not taken out. Spoolman did not answer.');
  expect(sent.map(([, to]) => to)).toEqual(['/7/move']);
  move = null;
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(box.getByRole('alert')).toContainText('The location is Dry cabinet now, but the spool is still listed in H2D AMS A slot 1.');
  free = null;
  await box.getByRole('button', { name: 'Unlink' }).click();
  await expect(box).toHaveCount(0);
  expect(sent.map(([, to]) => to)).toEqual(['/7/move', '/7/move', '/7/unassign', '/7/unassign']);
});
