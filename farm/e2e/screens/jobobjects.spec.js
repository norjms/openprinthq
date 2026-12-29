// Leaving objects out of a job, and printing some of a finished one again. Every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';
const row = { printer_id: 4, printer_name: 'P1S-01', library_file_id: 7, library_file_name: 'brackets.gcode.3mf', archive_id: 70, plate_id: 1, position: 1, filament_type: 'PETG', print_time_seconds: 5400 };
const OBJ = [[11, 'Bracket left'], [12, 'Bracket right'], [13, 'Cap']];
const plate = (out) => ({ can_skip: true, kind: 'bambu', objects: OBJ.map(([id, name]) => ({ id, name, skipped: out.includes(id) })) });

async function farm(page) {
  const asked = [];
  await page.route('**/engine/api/v1/printers/**', (r) => r.fulfill({ json: r.request().url().includes('/status') ? { connected: true, state: 'IDLE' } : [{ id: 4, name: 'P1S-01', model: 'P1S', connection_type: 'bambu' }] }));
  await page.route('**/engine/api/v1/queue/**', (r) => {
    const m = r.request().method(), p = new URL(r.request().url()).pathname.split('/queue/')[1];
    if (m !== 'GET' && p !== 'preflight') { asked.push([m, p, r.request().postDataJSON()]); return r.fulfill({ json: { id: 99 } }); }
    if (p === 'preflight') return r.fulfill({ json: { printers: [] } });
    if (p.endsWith('/objects')) return r.fulfill({ json: plate([12]) });
    return r.fulfill({ json: [{ ...row, id: 2, status: 'pending', skip_objects: [12], chosen_because: 'Fewer failed PLA prints: 1 of 41 here, 15 of 45 on X1C-1.' }, { ...row, id: 1, status: 'completed', library_file_name: 'done.gcode.3mf', library_file_id: 8, archive_id: 80 }] });
  });
  await page.route('**/engine/api/v1/archives/80/objects**', (r) => r.fulfill({ json: plate([13]) }));
  await page.route('**/engine/api/v1/archives/80', (r) => r.fulfill({ json: { id: 80 } }));
  await page.route('**/engine/api/v1/library/files/8', (r) => r.fulfill({ json: { id: 8 } }));
  await page.route('**/engine/api/v1/settings', (r) => { if (r.request().method() === 'PATCH') { asked.push(['SETTINGS', r.request().postDataJSON()]); return r.fulfill({ json: {} }); } return r.fulfill({ json: { queue_fewer_swaps: 'true', require_plate_clear: 'true' } }); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/queue`);
  return asked;
}

test('a waiting job leaves objects out', async ({ page }) => {
  const asked = await farm(page);
  await expect(page.getByText('Leaves out 1 object')).toBeVisible();
  await page.getByRole('button', { name: /^More for (?!done)/ }).click();
  await page.getByRole('menuitem', { name: 'Leave objects out' }).click();
  await expect(page.getByLabel('Bracket right')).not.toBeChecked();
  await page.getByLabel('Cap').click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/job-objects.png` });
  await page.getByRole('button', { name: 'Print 1 of 3' }).click();
  await expect.poll(() => asked).toContainEqual(['PATCH', '2', { skip_objects: [12, 13] }]);
});

test('only what was skipped prints again', async ({ page }) => {
  const asked = await farm(page);
  await page.getByRole('button', { name: /^More for done/ }).click();
  await page.getByRole('menuitem', { name: 'Print some of it again' }).click();
  await expect(page.getByLabel(/Cap/)).toBeChecked();
  await expect(page.getByLabel('Bracket left')).not.toBeChecked();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/print-some-again.png` });
  await page.getByRole('button', { name: 'Print 1 of 3 again' }).click();
  await expect.poll(() => asked.find((a) => a[0] === 'POST')?.[2]?.skip_objects).toEqual([11, 12]);
});

test('the two queue settings', async ({ page }) => {
  const asked = await farm(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel(/Fewer filament changes/)).toBeChecked();
  await page.getByLabel(/Send several copies once/).click();
  await expect.poll(() => asked).toContainEqual(['SETTINGS', { keep_file_for_next_copy: true }]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/queue-settings.png` });
});

test('the queue prefers printers that fail least, and the job says so', async ({ page }) => {
  const asked = await farm(page);
  await expect(page.getByTestId('chosen')).toHaveText('Fewer failed PLA prints: 1 of 41 here, 15 of 45 on X1C-1.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel(/Prefer printers that fail least/)).not.toBeChecked();
  await page.getByLabel(/Prefer printers that fail least/).click();
  await expect.poll(() => asked).toContainEqual(['SETTINGS', { queue_fewest_failures: true }]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/queue-rules.png` });
});
