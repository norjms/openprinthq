// Looking back at prints: Statistics, Print reports and Timelapses (OPHQ-350).
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;
const SHOTS = process.env.SHOTS_DIR || '';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
test.use({ viewport: { width: 1400, height: 1000 }, timezoneId: 'America/Chicago' });

const RUNS = [
  { id: 1, print_name: 'Lid', printer_name: 'H2D', status: 'completed', duration_seconds: 7200, filament_used_grams: 40, cost: 0.8, filament_color: '#FF0000,#00FF00', filament_type: 'PLA', created_at: '2026-12-10T12:00:00Z' },
  { id: 2, print_name: 'Hook', printer_name: 'MK4S', status: 'completed', duration_seconds: 3600, energy_kwh: 0.1, energy_cost: 0.01, energy_estimated: true, created_at: '2026-12-11T12:00:00Z' },
  { id: 3, print_name: 'Tray', printer_name: 'H2D', status: 'failed', failure_reason: 'filamentRunout', duration_seconds: 600, filament_used_grams: 5, cost: 0.1, created_at: '2026-12-12T12:00:00Z' },
  { id: 4, print_name: 'Box', printer_name: 'H2D', status: 'cancelled', failure_reason: 'userCancelled', duration_seconds: 60, created_at: '2026-12-13T12:00:00Z' }
];

test('a custom period is the days picked, and canceled prints are counted apart', async ({ page }) => {
  const asked = [];
  await page.route('**/engine/api/v1/print-log/**', (r) => { asked.push(new URL(r.request().url()).searchParams); return r.fulfill({ json: { items: RUNS, total: 4 } }); });
  await page.goto(ORIGIN + BASE + '/app/reports', { waitUntil: 'networkidle' });
  await page.getByLabel('Period').selectOption('custom');
  await page.getByLabel('From').fill('2026-12-01');
  await page.getByLabel('To', { exact: true }).fill('2026-12-31');
  await expect.poll(() => asked.at(-1)?.get('date_from')).toBe('2026-12-01T06:00:00.000Z');
  await expect.poll(() => asked.at(-1)?.get('date_to')).toBe('2027-01-01T05:59:59.999Z');
  await expect(page.locator('main')).toContainText('67%');
  await expect(page.locator('main')).toContainText('1 canceled, not counted');
  await expect(page.locator('main')).toContainText(/Dec 1, 2026.*Dec 31, 2026/);
  await expect(page.getByTestId('unweighed')).toContainText('1 finished print has no filament weight');
  await expect(page.getByTestId('guessed')).toContainText('The energy of 1 print is a guess');
  await shot(page, 'history-reports');
});

test('statistics say reasons in words and show every color', async ({ page }) => {
  await page.route('**/engine/api/v1/print-log/**', (r) => {
    const s = new URL(r.request().url()).searchParams.get('status');
    const items = s ? RUNS.filter((x) => x.status === s) : RUNS;
    return r.fulfill({ json: { items, total: items.length } });
  });
  await page.route('**/engine/api/v1/archives/analysis/failures**', (r) => r.fulfill({ json: { total_prints: 4, failed_prints: 2, failure_rate: 50, failures_by_reason: { userCancelled: 1, filamentRunout: 1 }, recent_failures: [{ print_name: 'Tray', failure_reason: 'filamentRunout' }] } }));
  await page.goto(ORIGIN + BASE + '/app/statistics', { waitUntil: 'networkidle' });
  await expect(page.locator('main')).toContainText('Canceled by someone');
  await expect(page.locator('main')).toContainText('Filament ran out');
  await expect(page.locator('main')).not.toContainText('userCancelled');
  await expect(page.locator('.recents .dot')).toHaveCount(2);
  await shot(page, 'history-statistics');
});

test('timelapses ask for every print with a video', async ({ page }) => {
  const asked = [];
  await page.route('**/engine/api/v1/archives/?**', (r) => { asked.push(r.request().url()); return r.continue(); });
  await page.goto(ORIGIN + BASE + '/app/timelapses', { waitUntil: 'networkidle' });
  expect(asked.some((u) => u.includes('has_timelapse=true'))).toBe(true);
  await expect(page.locator('main')).toContainText('Bambu Lab printers make the video');
  await shot(page, 'history-timelapses');
});
