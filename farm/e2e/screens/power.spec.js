// The plug on a printer's page: switching off says what it would do to the printer (OPHQ-361). Every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';

async function open(page, status, plug = {}) {
  const asked = [], E = '**/engine/api/v1';
  await page.route(`${E}/printers/4`, (r) => r.fulfill({ json: { id: 4, name: 'V24-01', model: 'Voron 2.4', connection_type: 'klipper' } }));
  await page.route(`${E}/printers/4/status`, (r) => r.fulfill({ json: { connected: true, progress: 0, hms_errors: [], ...status } }));
  await page.route(`${E}/smart-plugs/**`, (r) => {
    if (r.request().method() === 'POST') { asked.push(r.request().postDataJSON()); return r.fulfill({ json: { success: true } }); }
    if (r.request().url().endsWith('/status')) return r.fulfill({ json: { state: 'ON', reachable: true, energy: { power: 142, today: 1.21, total: 88.4 } } });
    return r.fulfill({ json: { id: 7, name: 'V24 plug', printer_id: 4, last_state: 'ON', auto_off: true, off_delay_mode: 'temperature', off_temp_threshold: 60, count_energy: true, controls_printer_power: true, ...plug } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/printers/4`);
  const box = page.locator('.power');
  await box.scrollIntoViewIfNeeded();
  await box.getByRole('button', { name: 'Turn off' }).click();
  return { asked, box };
}

test('switching off a printer with a print on it says so first', async ({ page }) => {
  const { asked, box } = await open(page, { state: 'RUNNING', temperatures: { nozzle: 215 } });
  await expect(box.getByRole('alert')).toHaveText(/has a print on it\. Switching it off ends that print/);
  await expect(box.getByText('when the nozzle is below 60°C')).toBeVisible();
  if (SHOTS) await box.screenshot({ path: `${SHOTS}/power-printing.png` });
  await box.getByRole('button', { name: 'Keep on' }).click();
  expect(asked).toEqual([]);
  await box.getByRole('button', { name: 'Turn off' }).click();
  await box.getByRole('button', { name: 'Switch off anyway' }).click();
  await expect.poll(() => asked).toEqual([{ action: 'off', force: true }]);
});

test('a hot nozzle is told, a cold printer just asks', async ({ page }) => {
  const hot = await open(page, { state: 'FINISH', temperatures: { nozzle: 131.4 } });
  await expect(hot.box.getByRole('alert')).toHaveText(/still at 131°C/);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const cold = await open(page, { state: 'IDLE', temperatures: { nozzle: 24 } });
  await expect(cold.box.getByText('Cut power?')).toBeVisible();
  await expect(cold.box.getByRole('alert')).toHaveCount(0);
  await cold.box.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => cold.asked).toEqual([{ action: 'off' }]);
});
