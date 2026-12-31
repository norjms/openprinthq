// The print queue page: sorting, a job's note and filament, editing, copying, grouping, and moving a job to another printer.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';
import * as F from './fixtures.mjs';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const url = `http://127.0.0.1:${PORT + 1}${BASE}/app/queue`;
const SHOTS = process.env.SHOTS_DIR || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/queue-${name}.png` }) : null);

test.use({ viewport: { width: 1440, height: 900 } });

// What the page asks the farm to do is answered here and noted.
async function open(page, answers = {}) {
  const sent = [];
  await page.route(/\/engine\/api\/v1\/(queue|library\/variant-groups|library\/files\/\d+\/variant-group)|\/api\/me\/prefs/, async (r) => {
    const q = r.request(), path = q.url().replace(/^.*?(\/engine\/api\/v1|\/api)/, '');
    if (q.method() !== 'GET') sent.push({ to: `${q.method()} ${path}`, body: q.postDataJSON() });
    for (const [part, json] of Object.entries(answers)) if (path.includes(part)) return r.fulfill(typeof json === 'number' ? { status: json, json: {} } : { json });
    return q.method() === 'GET' ? r.fallback() : r.fulfill({ json: { id: 99 } });
  });
  await page.goto(url);
  await expect(row(page, 'Gear housing')).toBeVisible();
  return sent;
}
const row = (page, name) => page.getByRole('group', { name, exact: true });
const names = (page) => page.locator('.list .row:not(.head-row) .name').evaluateAll((n) => n.map((x) => x.firstElementChild.textContent.trim()));

test('a row says what the job needs and why it waits', async ({ page }) => {
  await open(page);
  await expect(row(page, 'Hex planter, small')).toContainText('Order 1042. Use the textured plate.');
  await expect(row(page, 'Hex planter, small')).toContainText('Polymaker ASA');
  await expect(row(page, 'Hex planter, small')).toContainText('Restock, week 2');
  await expect(row(page, 'Cable winder').getByTestId('waiting')).toContainText('0.6');
  await shot(page, 'page');
});

test('columns sort, a second one with Shift, and the choice is kept', async ({ page }) => {
  const sent = await open(page);
  const time = page.locator('[data-col=time]');
  await time.click();
  const up = await names(page);
  expect(up.indexOf('Spool holder arm')).toBeLessThan(up.indexOf('Hex planter, small'));
  await time.click();
  await page.locator('[data-col=printer]').click({ modifiers: ['Shift'] });
  await expect.poll(() => sent.filter((s) => s.to === 'PUT /me/prefs' || s.to === 'PUT /api/me/prefs').at(-1)?.body).toEqual({ tables: { queue: [{ by: 'time', down: true }, { by: 'printer', down: false }] } });
  await shot(page, 'sorted');
});

test('a job is edited: note and retries', async ({ page }) => {
  const sent = await open(page);
  await row(page, 'Desk caddy').getByRole('button', { name: 'More for Desk caddy' }).click();
  await shot(page, 'menu');
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Note').fill('Gift wrap');
  await shot(page, 'edit');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box).toBeHidden();
  expect(sent).toEqual([{ to: 'PATCH /engine/api/v1/queue/14', body: { note: 'Gift wrap' } }]);
});

test('a job is copied with its settings', async ({ page }) => {
  const sent = await open(page);
  await row(page, 'Hex planter, small').getByRole('button', { name: /^More for/ }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect.poll(() => sent[0]?.body).toMatchObject({ library_file_id: 102, printer_id: 4, note: 'Order 1042. Use the textured plate.' });
  expect(sent[0].body.id).toBeUndefined();
});

test('two jobs get one name', async ({ page }) => {
  const sent = await open(page);
  await page.getByLabel('Select Desk caddy').check();
  await page.getByLabel('Select Gridfinity bin 3x2').check();
  await shot(page, 'select');
  await page.getByRole('button', { name: 'Group them' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Office');
  await page.getByRole('dialog').getByRole('button', { name: 'Group' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(JSON.stringify(sent[0].body)).toContain('Office');
});

test('a job moved to a printer of another model asks for the file made for it', async ({ page }) => {
  const sent = await open(page, { '/queue/preflight': { printers: [{ printer_id: 1, ok: false, reasons: ['File sliced for MK4S, printer is H2D'] }] }, 'variant-group': 404 });
  await row(page, 'Desk caddy').getByRole('combobox').selectOption({ label: 'H2D-01' });
  await expect(page.getByRole('dialog')).toContainText('H2D');
  await shot(page, 'other-file');
  expect(sent.filter((s) => s.to.startsWith('PATCH'))).toEqual([]);
});

test('a job dragged onto another row changes the order', async ({ page }) => {
  const sent = await open(page);
  const middle = async (name) => { const b = await row(page, name).locator('.name').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const [x, y] = await middle('Desk caddy');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y + 8, { steps: 3 });
  await expect(page.getByTestId('drop-printers')).toBeVisible();      // it moves the rows down
  await page.mouse.move(...await middle('Hex planter, small'), { steps: 5 }); await page.mouse.up();
  // It lands above a job of high priority, so it is one too, or the farm would start the other one first.
  await expect.poll(() => sent.map((s) => s.to)).toEqual(['PATCH /engine/api/v1/queue/14', 'POST /engine/api/v1/queue/reorder']);
  expect(sent[0].body).toEqual({ priority: 75 });
  expect(sent[1].body.items.slice(0, 2)).toEqual([{ id: 14, position: 1 }, { id: 12, position: 2 }]);
  await expect(page.getByRole('status').first()).toHaveText('Moved. Its priority is high now, like the jobs beside it.');
});

test('Print puts a waiting job first and says when it starts', async ({ page }) => {
  const sent = await open(page, { '/queue/16/preflight': { printers: [{ printer_id: 2, name: 'MK4S-01', reasons: ['Busy'] }] } });
  await row(page, 'Gridfinity bin 3x2').getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText('It is first in the queue now. It starts when MK4S-01 has finished its print.');
  expect(sent.map((s) => s.to)).toEqual(['POST /engine/api/v1/queue/16/start', 'PATCH /engine/api/v1/queue/16', 'POST /engine/api/v1/queue/reorder']);
  expect(sent[1].body).toEqual({ priority: 75 });
  expect(sent[2].body.items[0]).toEqual({ id: 16, position: 1 });
});

test('a job no printer can take says why before it is put first', async ({ page }) => {
  const sent = await open(page, { '/queue/14/preflight': { printers: [{ printer_id: 2, name: 'MK4S-01', reasons: ['Offline'] }] } });
  await row(page, 'Desk caddy').getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByTestId('cannot-start')).toContainText('MK4S-01: Offline');
  await shot(page, 'cannot-start');
  expect(sent).toEqual([]);
});

test('Stop asks first, and a job that prints has no Remove', async ({ page }) => {
  const sent = await open(page), lamp = row(page, 'Lamp shade');
  await lamp.getByRole('button', { name: 'More for Lamp shade' }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await lamp.getByRole('button', { name: 'Stop', exact: true }).click();
  expect(sent).toEqual([]);
  await lamp.getByRole('button', { name: 'Stop it' }).click();
  await expect.poll(() => sent.map((s) => s.to)).toEqual(['POST /engine/api/v1/queue/10/stop']);
});

test('Auto-assign says which jobs stayed and why', async ({ page }) => {
  const sent = await open(page, {
    '/queue/13/preflight': { printers: [{ printer_id: 3, name: 'MK3S-01', reasons: ['Needs a 0.6mm nozzle (has 0.4mm)'] }] },
    '/queue/15/preflight': { printers: [{ printer_id: 2, name: 'MK4S-01', reasons: ['Busy'] }] }
  });
  await page.getByRole('button', { name: /^Auto-assign/ }).click();
  await expect(page.getByTestId('not-assigned')).toContainText('Cable winder. MK3S-01: Needs a 0.6mm nozzle');
  expect(sent).toEqual([{ to: 'PATCH /engine/api/v1/queue/15', body: { printer_id: 2 } }]);
  await shot(page, 'auto-assign');
});

test('the jobs that ended stand apart and are cleared together', async ({ page }) => {
  const over = [{ id: 5, position: 1, status: 'completed', library_file_name: 'Old bracket', printer_id: 2, printer_name: 'MK4S-01' }, { id: 6, position: 2, status: 'cancelled', library_file_name: 'Old lid', printer_id: 1, printer_name: 'H2D-01' }];
  const sent = await open(page, { '/queue/': [...F.queue, ...over] });
  expect((await names(page)).slice(-2)).toEqual(['Old lid', 'Old bracket']);
  await page.getByRole('button', { name: 'Clear finished' }).click();
  await shot(page, 'finished');
  await page.getByRole('button', { name: 'Clear them' }).click();
  await expect.poll(() => sent.map((s) => s.to)).toEqual(['POST /engine/api/v1/queue/history/clear']);
});

test('without the wait for a cleared plate, Print asks before it starts on the last one', async ({ page }) => {
  const sent = await open(page, { '/queue/16/preflight': { printers: [{ printer_id: 2, name: 'MK4S-01', reasons: ['Plate not cleared'] }] } });
  await page.route(/\/engine\/api\/v1\/settings/, (r) => r.fulfill({ json: { require_plate_clear: false } }));
  await row(page, 'Gridfinity bin 3x2').getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByTestId('cannot-start')).toContainText('would start on top of what is still there');
  expect(sent).toEqual([]);
});

test('a job that lacks filament and would start on the last print says both before it goes', async ({ page }) => {
  const sent = await open(page, { '/queue/16/preflight': { printers: [{ printer_id: 2, name: 'MK4S-01', reasons: ['plate not cleared', 'missing filament: PETG'] }] } });
  await page.route(/\/engine\/api\/v1\/settings/, (r) => r.fulfill({ json: { require_plate_clear: false } }));
  await row(page, 'Gridfinity bin 3x2').getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByTestId('cannot-start')).toContainText('MK4S-01: missing filament: PETG');
  await expect(page.getByTestId('cannot-start')).toContainText("The plate of MK4S-01 isn't marked as cleared.");
  expect(sent).toEqual([]);
});

// Three held jobs of one project: one can go, one no printer can take, and one whose printer still has the last print on it.
const HELD = [[31, 'Left half'], [32, 'Right half'], [33, 'Lid']].map(([id, name]) => ({ id, position: id, status: 'pending', manual_start: true, project_id: 5, library_file_id: id, library_file_name: name, printer_id: 2, printer_name: 'MK4S-01', quantity: 1 }));
const heldRow = (page, name) => page.locator('.hrow').filter({ hasText: name });

test('Release all looks at each job as Release does: what must be asked about stays held', async ({ page }) => {
  const takes = (reasons) => ({ printers: [{ printer_id: 2, name: 'MK4S-01', reasons }] });
  const sent = await open(page, { '/queue/31/preflight': takes([]), '/queue/32/preflight': takes(['offline']), '/queue/33/preflight': takes(['plate not cleared']), '/queue/': [...F.queue, ...HELD] });
  await page.route(/\/engine\/api\/v1\/settings/, (r) => r.fulfill({ json: { require_plate_clear: false } }));
  await page.getByRole('button', { name: 'Release all' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Released 1 of 3. 2 stay held. The reason is under each.');
  expect(sent.map((s) => s.to)).toEqual(['POST /engine/api/v1/queue/31/start']);
  const asks = page.getByTestId('cannot-start');
  await expect(asks).toHaveCount(2);
  await expect(asks.nth(0)).toContainText('MK4S-01: offline');
  await expect(asks.nth(1)).toContainText('would start on top of what is still there');
  await shot(page, 'release-all');
  // One is answered, the other question stays.
  await asks.nth(0).getByRole('button', { name: 'Keep it held' }).click();
  await expect(asks).toHaveCount(1);
  await asks.getByRole('button', { name: 'Print it anyway' }).click();
  await expect.poll(() => sent.map((s) => s.to)).toEqual(['POST /engine/api/v1/queue/31/start', 'POST /engine/api/v1/queue/33/start']);
  await expect(asks).toHaveCount(0);
  await expect(heldRow(page, 'Right half')).toBeVisible();
});

test('Release all with the wait for a cleared plate on lets a job wait for its plate', async ({ page }) => {
  const takes = (reasons) => ({ printers: [{ printer_id: 2, name: 'MK4S-01', reasons }] });
  const sent = await open(page, { '/preflight': takes(['plate not cleared']), '/queue/': [...F.queue, ...HELD] });
  await page.route(/\/engine\/api\/v1\/settings/, (r) => r.fulfill({ json: { require_plate_clear: true } }));
  await page.getByRole('button', { name: 'Release all' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Released all 3. Each starts when its printer is ready.');
  expect(sent.map((s) => s.to)).toEqual([31, 32, 33].map((i) => `POST /engine/api/v1/queue/${i}/start`));
});
