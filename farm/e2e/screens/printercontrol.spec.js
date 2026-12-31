// The controls of one printer: what is offered, and what is said when the printer doesn't do it (OPHQ-340 to 342).
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';
import { printers, status } from './fixtures.mjs';

const BASE = process.env.BASE_PATH || '';
const HUB = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}${BASE}`;
const E = '**/api/engine/api/v1';
const shot = async (page, name) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }); };
const ok = { json: { success: true } };

/** Opens printer `id` with this status on top of its usual one. */
async function open(page, id, over = {}, meta = {}) {
  const now = { ...status[id], state: 'IDLE', ...over };
  await page.route(`${E}/printers/${id}`, (r) => r.fulfill({ json: { ...printers[id - 1], ...meta } }));
  await page.route(`${E}/printers/${id}/status`, (r) => r.fulfill({ json: now }));
  await page.route(`${E}/printers/${id}/refresh-status`, (r) => r.fulfill(ok));
  await page.goto(`${HUB}/app/printers/${id}`, { waitUntil: 'networkidle' });
  return now;
}
test.use({ viewport: { width: 1440, height: 900 } });

test('the nozzle the printer has active is lit, and filament waits for a switch', async ({ page }) => {
  let asked = 0;
  const now = await open(page, 1, { active_extruder: 1 });
  await page.route(`${E}/printers/1/select-extruder*`, (r) => { asked++; return r.fulfill(ok); });
  const left = page.getByRole('button', { name: 'Left', exact: true });
  const right = page.getByRole('button', { name: 'Right', exact: true });
  const push = page.getByRole('button', { name: 'Extrude filament' });
  await expect(left).toHaveClass(/on/);
  await expect(right).not.toHaveClass(/on/);
  await right.click();
  await expect(page.getByTestId('extruder-label')).toHaveText('Switching nozzle');
  await expect(push).toBeDisabled();
  now.active_extruder = 0;            // the printer says it switched
  await expect(push).toBeEnabled({ timeout: 8000 });
  await expect(right).toHaveClass(/on/);
  expect(asked).toBe(1);
  await expect(page.getByTestId('bed-warning')).toBeVisible();
  await shot(page, 'control-bambu');
});

test("a printer that refuses says why, and it stays on the page", async ({ page }) => {
  await open(page, 1);
  await page.route(`${E}/printers/1/bed-jog*`, (r) => r.fulfill({ status: 409, json: { detail: 'The printer did not do it: the plate is hot' } }));
  await page.getByRole('button', { name: /Move the bed down 1 millimeter/ }).click();
  const said = page.getByText('The printer did not do it: the plate is hot');
  await expect(said).toBeVisible();
  await page.waitForTimeout(4000);    // past the status read of every 3 seconds
  await expect(said).toBeVisible();
});

test('the no to a signed command, which comes later, is shown too', async ({ page }) => {
  const now = await open(page, 1, { late_refusal: { reason: 'an old one', at: 1 } });
  await expect(page.getByTestId('action-error')).toHaveCount(0);   // from before this page was opened
  now.late_refusal = { reason: 'the plate is not clear', at: 2 };
  await expect(page.getByTestId('action-error')).toContainText('The printer did not do it: the plate is not clear', { timeout: 8000 });
});

test('a printer without Developer Mode says so at the top, also while it prints', async ({ page }) => {
  await open(page, 1, { state: 'RUNNING', developer_mode: false, signed_control: false });
  await expect(page.getByTestId('developer-mode')).toContainText('ignores Pause, Stop, moves');
  await shot(page, 'control-developer-mode');
});

test('Emergency stop is only offered where there is something to stop', async ({ page }) => {
  await open(page, 1);
  await expect(page.getByRole('button', { name: 'Emergency stop' })).toBeDisabled();
  await open(page, 1, { state: 'RUNNING' });
  await expect(page.getByRole('button', { name: 'Emergency stop' })).toBeEnabled();
});

test('a Prusa shows no wheel, heat or G-code that it would refuse', async ({ page }) => {
  await open(page, 2, {}, { controls: { pause_resume_stop: true, print: true, home: false, temperature: false, gcode: false } });
  await expect(page.getByTestId('no-moves')).toContainText('Use its own screen');
  await expect(page.getByRole('button', { name: 'Home all axes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Extrude filament' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Set the Bed target temperature' })).toBeDisabled();
  await expect(page.getByText('G-code console')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Calibration' })).toHaveCount(0);
  await shot(page, 'control-prusa');
});

const KC = { extruders: ['extruder', 'extruder1'], light: null, light_candidates: [], chamber: null, chamber_candidates: [], level: null, bed_mesh: true, input_shaper: false, z_offset_apply: null };
test('Klipper: speed and flow say what happened, and Z offset works in a print', async ({ page }) => {
  const sent = [];
  let no = false;
  await page.route(`${E}/printers/4/klipper/console*`, (r) => r.fulfill({ json: { entries: [], homed_axes: 'xy' } }));
  const now = await open(page, 4, { state: 'printing', klipper_controls: KC, active_extruder: 1 });
  await page.route(`${E}/printers/4/gcode`, (r) => { sent.push(r.request().postDataJSON().command); return no ? r.fulfill({ status: 409, json: { detail: 'The printer did not do it: Must home axis first' } }) : r.fulfill(ok); });
  await expect(page.getByTestId('extruder-label')).toHaveText('Active tool: T1');
  await page.getByRole('button', { name: 'Set', exact: true }).first().click();
  await expect(page.getByText('Speed set to 100 %.')).toBeVisible();
  await page.getByRole('button', { name: '+0.01' }).click();
  expect(sent).toEqual(['M220 S100', 'SET_GCODE_OFFSET Z_ADJUST=0.01 MOVE=1']);
  await expect(page.getByRole('button', { name: 'Home all', exact: true })).toBeDisabled();
  for (const name of ['Save config', 'Firmware restart']) await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  no = true;
  await page.getByRole('button', { name: 'Set', exact: true }).nth(1).click();
  await expect(page.getByText('The printer did not do it: Must home axis first')).toBeVisible();
  await shot(page, 'control-klipper');
  now.state = 'IDLE';
  await expect(page.getByText('Z not homed yet, so moves will be refused.')).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole('button', { name: 'Save config', exact: true })).toBeEnabled();
});

test('a Klipper printer is not promised an AMS panel or a chamber heater', async ({ page }) => {
  await page.route(`${E}/printers/4/auto-clear`, (r) => r.fulfill({ status: 404, json: { detail: 'not here' } }));
  await page.route(`${E}/printers/4/nozzles*`, (r) => r.fulfill({ status: 404, json: { detail: 'not here' } }));
  await page.route(`${E}/maintenance/printers/4`, (r) => r.fulfill({ json: { total_print_hours: 1, maintenance_items: [] } }));
  await open(page, 4, { klipper_controls: KC });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Printer settings' });
  await expect(box.getByText('Bed ejection')).toBeVisible();
  await expect(box.getByText('Multi-material unit panel')).toHaveCount(0);
  await expect(box.getByText('Chamber heater')).toHaveCount(0);
});
