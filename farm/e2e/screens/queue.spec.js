// The print queue page: sorting, a job's note and filament, editing, copying, grouping, and moving a job to another printer.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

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
  await expect(row(page, 'Gear housing').getByRole('link', { name: 'Gear housing' })).toHaveAttribute('href', `${BASE}/app/files/101`);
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
  await row(page, 'Desk caddy').locator('.name').dragTo(row(page, 'Hex planter, small').locator('.name'));
  await expect.poll(() => sent.map((s) => s.to)).toContain('POST /engine/api/v1/queue/reorder');
});
