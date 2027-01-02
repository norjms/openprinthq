// A person's own accent and background color on the farm's pages: the hub's under a hub, painted before anything draws
// and never lost on the way, and the farm's own on a farm by itself.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '', port = Number(process.env.SCREENS_PORT || 4173);
const ALONE = `http://127.0.0.1:${port}${BASE}`, WITH_HUB = `http://127.0.0.1:${port + 1}${BASE}`;
const inHub = BASE.startsWith('/apps/');      // a build for the site root is a farm on its own
const value = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const own = (page) => page.evaluate(() => [...document.documentElement.style].filter((n) => n.startsWith('--ah-')));
const hubSays = (page, look) => page.route('**/api/nav/v1', async (r) => { const res = await r.fetch(); await new Promise((ok) => setTimeout(ok, 400)); await r.fulfill({ json: { ...(await res.json()), look } }); });

test('under a hub the farm takes the hub\'s colors, and the next page starts with them', async ({ page }) => {
  test.skip(!inHub);
  await hubSays(page, { accent: '#7c3aed', tint: '#b0304a' });
  // The farm's own saved look has other colors, from before it had a hub: they don't count, and never show.
  await page.route('**/api/appearance', (r) => r.fulfill({ json: { config: { accent: '#00ff00', tint: '#00ff00' } } }));
  await page.goto(WITH_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await expect.poll(() => value(page, '--ah-accent-fill')).toBe('#7c3aed');
  await page.addInitScript(() => {
    window.__seen = [];
    const note = () => { const v = document.documentElement.style.getPropertyValue('--ah-page-top'); if (window.__seen.at(-1) !== v) window.__seen.push(v); };
    document.addEventListener('readystatechange', () => { if (!window.__seen.length) { note(); new MutationObserver(note).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] }); } });
  });
  await page.goto(WITH_HUB + '/app/queue', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__seen)).toEqual([await value(page, '--ah-page-top')]);
  expect(await page.evaluate(() => document.querySelector('meta[name=theme-color]').content)).toBe(await value(page, '--ah-page'));
});

test('with nothing chosen on the hub nothing is set', async ({ page }) => {
  test.skip(!inHub);
  await hubSays(page, {});
  await page.route('**/api/appearance', (r) => r.fulfill({ json: { config: { accent: '#00ff00' } } }));
  await page.goto(WITH_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  expect(await own(page)).toEqual([]);
});

test('a farm on its own has the choice in its settings, and saves it', async ({ page }) => {
  test.skip(inHub);
  let saved = null;
  await page.route('**/api/appearance', (r) => { if (r.request().method() === 'PUT') { saved = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); } return r.fulfill({ json: { config: saved } }); });
  await page.goto(ALONE + '/app/settings?tab=look', { waitUntil: 'networkidle' });
  const accent = page.getByRole('group', { name: 'Accent', exact: true }), tint = page.getByRole('group', { name: 'Background', exact: true });
  await accent.getByRole('button', { name: 'Gold' }).click();
  expect(await value(page, '--ah-accent-fill')).toBe('#f2c744');
  await page.getByRole('button', { name: 'Revert' }).click();
  expect(await own(page)).toEqual([]);
  await accent.getByRole('button', { name: 'Gold' }).click();
  await tint.getByRole('button', { name: 'Forest' }).click();
  await page.getByRole('button', { name: 'Save appearance' }).click();
  await expect.poll(() => saved && [saved.accent, saved.tint]).toEqual(['#f2c744', '#2f8f4a']);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/own-colors-alone.png` });
  await page.goto(ALONE + '/app/queue', { waitUntil: 'networkidle' });
  expect(await value(page, '--ah-accent-fill')).toBe('#f2c744');
});
