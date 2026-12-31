// Save a still frame takes the camera on show, and the Cameras box says which one the farm's checks look through.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;
const SHOTS = process.env.SHOTS_DIR || '';
test.use({ viewport: { width: 1440, height: 900 } });
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

async function open(page) {
  await page.route(/\/api\/cameras$/, async (r) => {
    const res = await r.fetch(), body = await res.json();
    for (const c of body.streams) if (c.printer_id === 1) Object.assign(c, { vendor: 'bambu', checks: c.kind === 'builtin' });
    return r.fulfill({ response: res, json: body });
  });
  await page.goto(ORIGIN + BASE + '/app/printers/1');
  await expect(page.getByTestId('camera-switch').first()).toBeVisible({ timeout: 20_000 });
}
const still = (page) => page.getByRole('button', { name: 'Save a still frame' });

test('the still is of the camera on show', async ({ page }) => {
  await open(page);
  const asked = [];
  page.on('request', (r) => { if (r.resourceType() === 'fetch' && /camera\/snapshot|cameras\/frame/.test(r.url())) asked.push(new URL(r.url())); });
  for (const [kind, from] of [['Chamber', /cameras\/frame\.jpeg/], ['Printer camera', /printers\/1\/camera\/snapshot/]]) {
    await page.getByTestId('camera-switch').filter({ hasText: kind }).first().click();
    asked.length = 0;
    const [file] = await Promise.all([page.waitForEvent('download'), still(page).first().click()]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`^H2D-01 ${kind}.* \\d{4}-\\d\\d-\\d\\d \\d\\d\\.\\d\\d\\.\\d\\d\\.jpg$`));
    expect(asked.some((u) => from.test(u.pathname))).toBe(true);
  }
});

test('a camera that gives no picture says so, and the box names the camera the checks use', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('camera-looks')).toHaveText('Plate checks, end photos and timelapses use Printer camera.');
  await page.getByTestId('camera-looks').scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/camera-box.png` });
  await page.route(/\/api\/cameras\/frame\.jpeg|\/camera\/snapshot/, (r) => r.fulfill({ status: 502, json: { error: 'the camera did not return a frame' } }));
  await still(page).first().click();
  await expect(page.getByText(/gave no picture just now\. Try again in a moment\./)).toBeVisible();
});
