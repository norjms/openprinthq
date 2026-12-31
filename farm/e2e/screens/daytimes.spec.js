// Prices and quiet hours by time of day, and the sound for a print that is done.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (r) => `http://127.0.0.1:${PORT + 1}${BASE}${r}`;
const SHOTS = process.env.SHOTS_DIR || '';

async function settings(page, more) {
  const put = [];
  await page.route('**/engine/api/v1/settings', (r) => {
    if (r.request().method() === 'PATCH') put.push(r.request().postDataJSON());
    return r.fulfill({ json: { currency: 'USD', energy_cost_per_kwh: 0.15, ...more } });
  });
  return put;
}

const ELSEWHERE = "under a hub these cards are on the hub's Settings page (frontend/tests/settings.spec.js): run this with a build at the site root";

test('a night price and quiet hours are saved with the browser\'s time zone', async ({ page }) => {
  test.skip(BASE.startsWith('/apps/'), ELSEWHERE);
  await page.setViewportSize({ width: 1440, height: 1100 });
  const put = await settings(page, { energy_price_source: 'fixed', energy_price_times: '', queue_no_new_jobs: '' });
  await page.goto(at('/app/settings?tab=costs'));
  const prices = page.getByTestId('price-times'), quiet = page.getByTestId('no-new-jobs');
  await prices.getByRole('checkbox').check();
  await prices.getByRole('button', { name: 'Add a time' }).click();
  await prices.getByRole('button', { name: 'Save' }).click();
  await expect(prices).toContainText('Give each time a price.');
  expect(put).toEqual([]);
  await prices.getByLabel('Price per kWh').fill('0.09');
  await prices.getByRole('button', { name: 'Save' }).click();
  await expect(prices).toContainText('Saved.');
  if (SHOTS) { await prices.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/day-times.png` }); }
  await page.goto(at('/app/settings?tab=printing'));
  await quiet.getByRole('checkbox').check();
  await quiet.getByLabel('No new jobs from').fill('21:30');
  await quiet.getByRole('button', { name: 'Save' }).click();
  await expect(quiet).toContainText('Saved.');
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(put[0].energy_price_source).toBe('times');
  expect(JSON.parse(put[0].energy_price_times)).toEqual({ tz, slots: [{ from: '23:00', to: '07:00', price: 0.09 }] });
  expect(JSON.parse(put[1].queue_no_new_jobs)).toEqual({ on: true, from: '21:30', to: '07:00', tz });
});

test('an engine without these settings shows neither', async ({ page }) => {
  test.skip(BASE.startsWith('/apps/'), ELSEWHERE);
  await settings(page, {});
  await page.goto(at('/app/settings?tab=costs'));
  await expect(page.getByText('per kWh').first()).toBeVisible();
  await expect(page.getByTestId('price-times')).toHaveCount(0);
});

test('a farm page plays the sound when another print is done', async ({ page }) => {
  let done = 4, asked = 0;
  await page.clock.install();
  await page.addInitScript(() => {
    window.played = 0;
    const real = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a) { window.played++; return real.apply(this, a); };
  });
  await page.route('**/api/stats', (r) => { if (new URL(r.request().url()).pathname !== '/api/stats') return r.fallback(); asked++; return r.fulfill({ json: { last_done: done } }); });
  await page.goto(at('/app/statistics'));
  await page.mouse.click(700, 60);             // browsers want a click before the first sound
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.clock.fastForward(31000);
  await expect.poll(() => asked).toBeGreaterThan(1);
  expect(await page.evaluate(() => window.played)).toBe(0);
  done = 5;
  await page.clock.fastForward(31000);
  await expect.poll(() => page.evaluate(() => window.played)).toBe(2);
});
