// A printer's status label opens a menu that clears or fixes that status, on the overview and on the printer list.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (r) => `http://127.0.0.1:${PORT + 1}${BASE}${r}`;
const SHOTS = process.env.SHOTS_DIR || '';

// Printer 1 answers with this status; every step is answered here and noted.
async function printer(page, status) {
  const now = { connected: true, progress: 0, hms_errors: [], ...status }, sent = [];
  await page.route('**/engine/api/v1/printers/1/status', (r) => r.fulfill({ json: now }));
  await page.route(/\/engine\/api\/v1\/printers\/1\/(clear-plate|connect|refresh-status|hms\/clear|print\/\w+)$/, (r) => {
    const what = r.request().url().split('/printers/1/')[1];
    if (what !== 'refresh-status') sent.push(what);
    if (what === 'clear-plate') now.awaiting_plate_clear = false;
    if (what === 'print/stop') now.state = 'IDLE';
    return r.fulfill({ json: what === 'connect' ? { connected: false } : { success: true } });
  });
  return { now, sent };
}
const label = (page) => page.getByRole('region', { name: 'Printing now' }).getByRole('button', { name: /^H2D-01:/ });

test('a finished print: the plate is marked clear from the label', async ({ page }) => {
  const { sent } = await printer(page, { state: 'FINISH', awaiting_plate_clear: true, subtask_name: 'Raizer_BL' });
  await page.goto(at('/app'));
  await label(page).click();
  const menu = page.getByRole('dialog', { name: 'H2D-01: The plate needs clearing' });
  await expect(menu).toContainText('Raizer_BL is finished.');
  await expect(menu).toBeInViewport({ ratio: 1 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/status-menu-overview.png` });
  await menu.getByRole('button', { name: 'Plate is clear' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('region', { name: 'Printing now' }).locator('.now-row').filter({ hasText: 'H2D-01' }).locator('.nr-state')).toHaveText(/^\s*Ready\s*$/);
  expect(sent).toEqual(['clear-plate']);
});

test('stopping a paused print asks first', async ({ page }) => {
  const { sent } = await printer(page, { state: 'PAUSE', subtask_name: 'Lid', progress: 41 });
  await page.goto(at('/app/printers'));
  const chip = page.getByRole('article', { name: 'H2D-01' }).getByRole('button', { name: /^H2D-01:/ }).first();
  await chip.click();
  const menu = page.locator('.ah-status-menu:popover-open');
  await menu.getByRole('button', { name: 'Cancel print' }).click();
  await expect(menu).toContainText('Stop Lid?');
  expect(sent).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/status-menu-stop.png` });
  await menu.getByRole('button', { name: 'Keep printing' }).click();
  await menu.getByRole('button', { name: 'Cancel print' }).click();
  await menu.getByRole('button', { name: 'Stop the print' }).click();
  await expect(menu).toBeHidden();
  expect(sent).toEqual(['print/stop']);
});

test('a printer that still does not answer says so in the menu', async ({ page }) => {
  await printer(page, { connected: false });
  await page.goto(at('/app/printers'));
  await page.getByRole('article', { name: 'H2D-01' }).getByRole('button', { name: 'H2D-01: Offline' }).click();
  const menu = page.locator('.ah-status-menu:popover-open');
  await menu.getByRole('button', { name: 'Try again' }).click();
  await expect(menu.getByRole('alert')).toContainText("still doesn't answer");
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

// The H2C on Dec 25: the page said Error, "Nothing printing", and offered nothing.
test("a printer's own page says why it shows Error, and clears it there", async ({ page }) => {
  const { sent } = await printer(page, { state: 'FAILED', hms_errors: [{ full_code: '0500060000020006', description: null, severity: 2 }] });
  let list = [{ id: 21, printer_id: 1, source: 'bambu', code: 'unexplained', severity: 'serious', first_seen: '2026-12-25T20:34:12Z', error_code: '0500-0600-0002-0006',
    title: 'The printer ended the print and did not say why',
    detail: "The only code it shows is HMS_0500-0600-0002-0006, which Bambu Lab publishes no text for. Other codes of this group are about the printer's cameras.",
    action: "Look at the printer's screen. If the next print does not start either, turn the printer off and on." }];
  await page.route('**/api/farm/alarms?state=active', (r) => r.fulfill({ json: { alarms: list } }));
  await page.route('**/engine/api/v1/alarms/21/dismiss', (r) => { sent.push('dismiss'); list = []; return r.fulfill({ json: { dismissed: 1 } }); });
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'H2D-01: Error' }).click();
  const menu = page.locator('.ah-status-menu:popover-open');
  await expect(menu).toContainText('did not say why');
  await expect(menu).toContainText('HMS_0500-0600-0002-0006');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole('link')).toHaveCount(0);                          // it is this page
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/status-menu-page.png` });
  await menu.getByRole('button', { name: 'Clear alert' }).click();
  await expect(page.getByRole('button', { name: 'H2D-01: Error' })).toHaveCount(0);
  await expect(page.locator('.pv-title')).toContainText('Ready');               // though the printer still sends the code
  expect(sent).toEqual(['hms/clear', 'dismiss']);
});

test('a print the printer did not start is an alert that leads to the queue', async ({ page }) => {
  await printer(page, { state: 'FINISH' });
  await page.route('**/api/farm/alarms?state=active', (r) => r.fulfill({ json: { alarms: [{ id: 22, printer_id: 1, source: 'bambu', code: 'print_not_started',
    severity: 'serious', first_seen: '2026-12-25T20:33:40Z', error_code: null, title: 'The printer did not start the print it was sent',
    detail: 'The job is back in the queue and will be sent again.', action: "Look at the printer's screen for a question or an error." }] } }));
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'H2D-01: Error' }).click();
  const menu = page.locator('.ah-status-menu:popover-open');
  await expect(menu).toContainText('did not start the print');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/status-menu-not-started.png` });
  await menu.getByRole('button', { name: 'Open the print queue' }).click();
  await expect(page).toHaveURL(/\/app\/queue$/);
});

// OPHQ-383: the words clear a plate wherever they show.
test('the printer page title and the camera page clear the plate too', async ({ page }) => {
  const { now, sent } = await printer(page, { state: 'FINISH', awaiting_plate_clear: true, subtask_name: 'Raizer_BL' });
  for (const where of ['/app/printers/1', '/app/printers/1/camera']) {
    now.awaiting_plate_clear = true;
    await page.goto(at(where));
    await page.getByRole('button', { name: /^H2D-01: / }).first().click();
    const menu = page.locator('.ah-status-menu:popover-open');
    await expect(menu).toContainText('Raizer_BL is finished.');
    await expect(menu).toBeInViewport({ ratio: 1 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/status-menu${where.replaceAll('/', '-')}.png` });
    await menu.getByRole('button', { name: 'Plate is clear' }).click();
    await expect(menu).toBeHidden();
  }
  expect(sent).toEqual(['clear-plate', 'clear-plate']);
});

test('an error comes off first, and the full plate under it second', async ({ page }) => {
  const { sent } = await printer(page, { state: 'FAILED', awaiting_plate_clear: true, hms_errors: [{ full_code: '0500060000020006', description: null, severity: 2 }] });
  await page.route('**/api/farm/alarms?state=active', (r) => r.fulfill({ json: { alarms: [{ id: 21, printer_id: 1, source: 'bambu', code: 'unexplained', severity: 'serious',
    first_seen: '2026-12-25T20:34:12Z', error_code: '0500-0600-0002-0006', title: 'The printer ended the print and did not say why', detail: '', action: '' }] } }));
  await page.route('**/engine/api/v1/alarms/21/dismiss', (r) => { sent.push('dismiss'); return r.fulfill({ json: { dismissed: 1 } }); });
  await page.goto(at('/app/printers'));
  // The label says the plate, the line under it the error: each opens with what it says.
  const card = page.getByRole('article', { name: 'H2D-01' }), menu = page.locator('.ah-status-menu:popover-open');
  await card.getByRole('button', { name: 'H2D-01: Clear plate' }).click();
  await expect(menu.getByRole('button').first()).toHaveText('Plate is clear');
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: 'H2D-01: The printer ended the print and did not say why' }).click();
  await expect(menu).toContainText('Its plate needs clearing too.');
  const names = (await menu.getByRole('button').allInnerTexts()).map((t) => t.trim());
  expect(names.slice(0, 2)).toEqual(['Clear alert', 'Plate is clear']);
  await menu.getByRole('button', { name: 'Clear alert' }).click();
  await expect.poll(() => sent).toEqual(['hms/clear', 'dismiss']);
});
