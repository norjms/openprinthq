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
  const chip = page.getByRole('article', { name: 'H2D-01' }).getByRole('button', { name: /^H2D-01:/ });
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
