// What a printer reports as wrong, in words: on its card and on its own page, from the hub when it answers and from the
// engine when it does not (fixtures.mjs, hubAlarms and alarms).
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (r, hub = true) => `http://127.0.0.1:${PORT + (hub ? 1 : 0)}${BASE}${r}`;
const SHOTS = process.env.SHOTS_DIR || '';

test('a card says what is wrong with a printer that waits', async ({ page }) => {
  await page.goto(at('/app/printers'));
  const card = page.getByRole('article', { name: 'MK3S-01' });
  await expect(card).toContainText('The printer is out of filament');
  await expect(card).toContainText('Error');
  await expect(page.getByRole('article', { name: 'H2D-01' })).not.toContainText('Nozzle Camera');   // a warning while it prints
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/printer-errors-list.png` });
});

test('its page has the details, and the code is small', async ({ page }) => {
  await page.goto(at('/app/printers/3'));
  const e = page.getByTestId('printer-error');
  await expect(e).toContainText('The printer is out of filament');
  await expect(e).toContainText('Load filament, then resume the print.');
  await expect(e.getByRole('button', { name: 'Clear alerts' })).toHaveCount(0);                      // only Bambu has it
  await page.goto(at('/app/printers/1'));
  await expect(page.getByTestId('printer-error').locator('b')).toHaveText('Nozzle Camera is malfunctioning');
  await expect(page.getByTestId('printer-error').locator('.acode')).toHaveText('Code 0C00-0100-0002-0014');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/printer-errors-page.png` });
});

test('without the hub the engine is asked', async ({ page }) => {
  await page.goto(at('/app/printers/3', false));
  await expect(page.getByTestId('printer-error')).toContainText('The printer reports an error');
});
