// Alerts a printer clears by itself: picked in its settings or on its status label, and said where they were cleared.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (r) => `http://127.0.0.1:${PORT + 1}${BASE}${r}`;
const SHOTS = process.env.SHOTS_DIR || '';
const CAMERA = 'Toolhead Camera initialization failed. This print can still continue, but some AI functions will be disabled. If you encounter this issue again after restarting, please contact customer support.';
const utc = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString().slice(0, 19);

// Printer 1's list, as the engine answers it; what is picked is noted.
async function engine(page, { on = false, recent = [], choices } = {}) {
  const cam = 'The print goes on without the checks that camera makes.';
  const now = { printer_id: 1, window_minutes: 20, every_seconds: 30, max_tries: 3, recent,
    choices: choices || [
      { source: 'bambu', code: '0500_8092', message: CAMERA, note: cam, on, seen: 22, last_seen: utc(30) },
      { source: 'bambu', code: '0C00_8034', message: 'Liveview Camera initialization failed. This print can still continue.', note: cam, on: false, seen: 0, last_seen: null },
      { source: 'bambu', code: '0500_8062', message: 'The print plate marker was not detected. Please confirm the plate is in place.', note: "Check that the plate is on and straight: this alert can also mean that it isn't.", on: false, seen: 0, last_seen: null }],
    kept_out: [{ what: 'Heat, fans and fire', why: 'going on could overheat the printer' }, { what: 'Doors and covers', why: 'somebody may have a hand inside' }] };
  const put = [];
  await page.route('**/engine/api/v1/printers/1/auto-clear', (r) => {
    if (r.request().method() === 'PUT') { const b = r.request().postDataJSON(); put.push(b); for (const c of now.choices) if (c.code === b.code) c.on = b.on; }
    return r.fulfill({ json: now });
  });
  return put;
}
const status = (page, s) => page.route('**/engine/api/v1/printers/1/status', (r) => r.fulfill({ json: { connected: true, progress: 0, hms_errors: [], ...s } }));

test('an alert is turned on and off in the settings of its printer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const put = await engine(page, { recent: [{ id: 5, source: 'bambu', code: '0500_8092', message: CAMERA, job: 'Retraction', at: utc(40), tries: 1, result: 'went_on', why: null }] });
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const box = page.getByTestId('auto-clear');
  const camera = box.getByRole('checkbox', { name: /^Toolhead Camera initialization failed/ });
  await expect(camera).not.toBeChecked();
  await expect(box).toContainText('Seen 22 times');
  await camera.check();
  await expect(camera).toBeChecked();
  await box.getByText('Alerts that always wait for you').click();
  await expect(box).toContainText('Doors and covers: somebody may have a hand inside.');
  await box.getByText('What was cleared').click();
  await expect(box).toContainText('Retraction: "Toolhead Camera initialization failed" paused the print on');
  await box.getByText('More alerts').click();
  await box.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/auto-clear-settings.png` });
  await camera.uncheck();
  expect(put).toEqual([{ source: 'bambu', code: '0500_8092', on: true }, { source: 'bambu', code: '0500_8092', on: false }]);
});

test('a printer with nothing to pick says so', async ({ page }) => {
  await engine(page, { choices: [] });
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('auto-clear')).toContainText('sends no alerts that are safe to clear');
});

test('the alert that paused a print can clear by itself from now on', async ({ page }) => {
  const put = await engine(page);
  await status(page, { state: 'PAUSE', subtask_name: 'Retraction' });
  await page.route('**/api/farm/alarms?state=active', (r) => r.fulfill({ json: { alarms: [{ id: 31, printer_id: 1, source: 'bambu', code: '0500_8092', severity: 'serious',
    first_seen: utc(1), title: 'Toolhead Camera initialization failed', detail: 'This print can still continue.', action: null, error_code: '0500-8092', clears_itself: put.length > 0 }] } }));
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'H2D-01: Error' }).click();
  const menu = page.locator('.ah-status-menu:popover-open');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/auto-clear-menu.png` });
  await menu.getByRole('button', { name: 'Always clear this alert for me' }).click();
  await expect(menu).toBeHidden();
  expect(put).toEqual([{ source: 'bambu', code: '0500_8092', on: true }]);
  await page.getByRole('button', { name: 'H2D-01: Error' }).click();
  await expect(menu).toContainText('OpenPrintHQ clears this one by itself');
  await expect(menu.getByRole('button', { name: 'Always clear this alert for me' })).toHaveCount(0);
});

test('an alert that stops no print can clear by itself too, by its full code, and only the settings speak of it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const NOZZLE = '0C00010000020014', message = 'Nozzle Camera is malfunctioning. If this issue occurs multiple times during printing, please contact customer support.';
  const recent = [];
  const put = await engine(page, { recent, choices: [{ source: 'bambu', code: NOZZLE, message, note: "It doesn't stop the print.", pauses: false, on: false, seen: 20, last_seen: utc(30) }] });
  await status(page, { state: 'RUNNING', subtask_name: 'Retraction', progress: 12 });
  await page.route('**/api/farm/alarms?state=active', (r) => r.fulfill({ json: { alarms: put.length ? [] : [{ id: 32, printer_id: 1, source: 'bambu', code: '0C00_0014', full_code: NOZZLE, severity: 'serious',
    first_seen: utc(1), title: 'Nozzle Camera is malfunctioning', detail: null, action: null, error_code: '0C00-0100-0002-0014', clears_itself: false, auto_clear_code: NOZZLE }] } }));
  await page.goto(at('/app/printers/1'));
  await expect(page.getByTestId('printer-error')).toContainText('Nozzle Camera is malfunctioning');
  await page.getByRole('button', { name: 'H2D-01: Printing' }).click();
  await page.locator('.ah-status-menu:popover-open').getByRole('button', { name: 'Always clear this alert for me' }).click();
  await expect(page.getByTestId('printer-error')).toHaveCount(0);
  expect(put).toEqual([{ source: 'bambu', code: NOZZLE, on: true }]);
  recent.push({ id: 7, source: 'bambu', code: NOZZLE, message, job: 'Retraction', at: utc(3), tries: 0, result: 'cleared', why: null });
  await page.reload();
  await expect(page.getByText('Retraction').first()).toBeVisible();
  await expect(page.getByTestId('cleared-by-itself')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const box = page.getByTestId('auto-clear');
  await expect(box.getByRole('checkbox', { name: /^Nozzle Camera is malfunctioning/ })).toBeChecked();
  await expect(box).toContainText("An alert that doesn't stop the print is only taken off the list.");
  await box.getByText('What was cleared').click();
  await expect(box).toContainText('OpenPrintHQ cleared it while the print went on.');
  await box.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/auto-clear-stops-nothing.png` });
});

test('the printer page says what was cleared in this print, or why it was left', async ({ page }) => {
  const e = { id: 6, source: 'bambu', code: '0500_8092', message: CAMERA, job: 'Retraction', at: utc(3), tries: 1, result: 'went_on', why: null };
  await engine(page, { on: true, recent: [e, { ...e, id: 5, job: 'Another print' }] });
  await status(page, { state: 'RUNNING', subtask_name: 'Retraction', progress: 12 });
  await page.goto(at('/app/printers/1'));
  await expect(page.getByTestId('cleared-by-itself')).toContainText('OpenPrintHQ cleared it and the print went on.');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/auto-clear-page.png` });
  Object.assign(e, { result: 'left_alone', why: 'The printer also reports: The front door is open' });
  await page.reload();
  await expect(page.getByTestId('cleared-by-itself')).toContainText('left it for you. The printer also reports: The front door is open.');
});
