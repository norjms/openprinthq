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

const svg = (ink) => `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="64" viewBox="0 0 420 64"><text x="4" y="46" font-family="sans-serif" font-size="40" font-weight="700" fill="${ink}">EXAMPLE PRINTS</text></svg>`;
for (const [kind, ink, pale] of [['mid', '#6b83a3', false], ['light', '#ffffff', true]]) {
  // Under a hub there is one logo, the hub's; a farm on its own has its own.
  test(`a report carries the shop's logo in place of the name, and a ${kind} one reads on paper`, async ({ page }) => {
    await page.route('**/engine/api/v1/print-log/**', (r) => r.fulfill({ json: { items: RUNS, total: 4 } }));
    const own = { config: { branding: { siteName: 'Example Prints', logos: { light: '', dark: BASE ? 'data:image/svg+xml;base64,AAAA' : `data:image/svg+xml,${encodeURIComponent(svg(ink))}`, accessible: '' } } } };
    await page.route(`**${BASE}/api/appearance`, (r) => r.fulfill({ json: own }));
    await page.route(ORIGIN + '/api/brand/v1', (r) => r.fulfill({ json: { wordmark: '/api/brand/v1/wordmark?v=abc' } }));
    await page.route(ORIGIN + '/api/brand/v1/wordmark?v=abc', (r) => r.fulfill({ contentType: 'image/svg+xml', body: svg(ink) }));
    await page.goto(ORIGIN + BASE + '/app/reports', { waitUntil: 'networkidle' });
    const mark = page.getByRole('img', { name: 'Example Prints' });
    await expect(mark).toBeVisible();
    if (BASE) await expect(mark).toHaveAttribute('src', '/api/brand/v1/wordmark?v=abc');
    await expect(page.locator('.rhead .logo')).toHaveCount(0);
    expect(await mark.evaluate((i) => i.naturalWidth)).toBe(420);
    await shot(page, `history-logo-${kind}`);
    await page.emulateMedia({ media: 'print' });
    const ground = await mark.evaluate((i) => getComputedStyle(i).backgroundColor);
    expect(ground).toBe(pale ? 'rgb(22, 24, 29)' : 'rgba(0, 0, 0, 0)');
    await shot(page, `history-logo-${kind}-paper`);
    await page.emulateMedia({ media: null });
    await page.goto(ORIGIN + BASE + '/legal', { waitUntil: 'networkidle' });
    await expect(page.getByRole('img', { name: 'Example Prints' }).first()).toBeVisible();
    await shot(page, `history-logo-${kind}-license`);
  });
}

test('a report is printed on its own, in dark ink, over as many pages as it needs', async ({ page }) => {
  const many = Array.from({ length: 120 }, (_, i) => ({ ...RUNS[0], id: 100 + i, print_name: `Part ${i + 1}` }));
  await page.route('**/engine/api/v1/print-log/**', (r) => r.fulfill({ json: { items: many, total: 120 } }));
  await page.goto(ORIGIN + BASE + '/app/reports', { waitUntil: 'networkidle' });
  await expect(page.getByText('Part 120', { exact: true })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.ah-sidebar')).toBeHidden();
  await expect(page.locator('.ah-header')).toBeHidden();
  const ink = await page.locator('.report .sec, .report .doc, .report .logo, .report td, .report .v').evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).color))]);
  expect(ink).toEqual(['rgb(17, 17, 17)']);
  // Nothing scrolls inside the page: what is below the first sheet goes on the next one.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(3000);
  if (SHOTS) await page.pdf({ path: `${SHOTS}/history-report.pdf`, format: 'Letter', printBackground: false });
});

test('without a logo a report carries the name', async ({ page }) => {
  await page.route('**/engine/api/v1/print-log/**', (r) => r.fulfill({ json: { items: RUNS, total: 4 } }));
  await page.goto(ORIGIN + BASE + '/app/reports', { waitUntil: 'networkidle' });
  await expect(page.locator('.rhead .logo')).toHaveText('OpenPrintHQ Farm');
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
