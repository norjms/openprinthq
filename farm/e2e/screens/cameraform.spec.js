// Add camera and Edit camera: the user name and password go to the farm exactly as typed, and a camera that has them
// saved says so and keeps them.
// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from 'node:fs';
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;
const at = (r) => ORIGIN + BASE + r;
const HARD = ' p@ss/w#rd? 100%:%40! ';
const shot = async (page, name) => {
  if (!process.env.SHOTS_DIR) return;
  fs.mkdirSync(process.env.SHOTS_DIR, { recursive: true });
  await page.locator('.modal').screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

// The page reads the list again after a save, which may still be under way when a check is over.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

/** What the page sends to add or change a camera; answers `reply` to each. */
async function sent(page, reply = { status: 200, json: { id: 7 } }, password = true) {
  const seen = [];
  await page.route(/\/api\/cameras(\/\d+)?$/, async (r) => {
    if (r.request().method() === 'GET') {
      const res = await r.fetch();
      const body = await res.json();
      Object.assign(body.streams.find((c) => c.kind === 'extra'), { has_login: true, has_password: password });
      return r.fulfill({ response: res, json: body });
    }
    seen.push([r.request().method(), r.request().postDataJSON()]);
    return r.fulfill(reply);
  });
  return seen;
}

test('a new camera: the password goes as it is typed, with no codes, and shows only when asked', async ({ page }) => {
  const seen = await sent(page);
  await page.goto(at('/app/printers/1'));
  await page.getByTestId('camera-add').click();
  await page.getByTestId('camera-label').fill('Chamber');
  await page.getByTestId('camera-url').fill('rtsps://192.0.2.13:322/stream0');
  await page.getByTestId('camera-username').fill('cam@home');
  const pw = page.getByTestId('camera-password');
  await pw.pressSequentially(HARD);
  await expect(pw).toHaveAttribute('type', 'password');
  await shot(page, 'camera-add');
  await page.getByTestId('camera-show').click();
  await expect(pw).toHaveAttribute('type', 'text');
  await expect(pw).toHaveValue(HARD);
  await page.getByTestId('camera-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect(seen).toEqual([['POST', { printer_id: 1, name: 'Chamber', url: 'rtsps://192.0.2.13:322/stream0', username: 'cam@home', password: HARD }]]);
});

test('a camera without a sign-in sends none, and the farm\'s own words show when it refuses', async ({ page }) => {
  const seen = await sent(page, { status: 400, json: { error: 'Type them in their own boxes.' } });
  await page.goto(at('/app/printers/1'));
  await page.getByTestId('camera-add').click();
  await page.getByTestId('camera-label').fill('Chamber');
  await page.getByTestId('camera-url').fill('rtsp://cam:a b@mycam/s');
  await page.getByTestId('camera-save').click();
  await expect(page.locator('.modal [role=alert]')).toHaveText('Type them in their own boxes.');
  expect(seen).toEqual([['POST', { printer_id: 1, name: 'Chamber', url: 'rtsp://cam:a b@mycam/s' }]]);
});

test('editing says the sign-in is saved, keeps it, and can remove it', async ({ page }) => {
  const seen = await sent(page);
  await page.goto(at('/app/printers/1'));
  const edit = page.getByRole('button', { name: 'Edit Chamber' });
  await edit.click();
  await expect(page.getByTestId('camera-password')).toHaveAttribute('placeholder', /Saved/);
  await shot(page, 'camera-edit');
  await page.getByTestId('camera-url').fill('rtsp://192.0.2.32:554/stream1');
  await page.getByTestId('camera-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await edit.click();
  await page.getByTestId('camera-forget').check();
  await expect(page.getByTestId('camera-password')).toBeDisabled();
  await page.getByTestId('camera-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect(seen).toEqual([['PATCH', { name: 'Chamber', url: 'rtsp://192.0.2.32:554/stream1' }], ['PATCH', { name: 'Chamber', username: '', password: '' }]]);
});

test('a camera with only a user name does not claim a password', async ({ page }) => {
  await sent(page, undefined, false);
  await page.goto(at('/app/printers/1'));
  await page.getByRole('button', { name: 'Edit Chamber' }).click();
  await expect(page.getByTestId('camera-username')).toHaveAttribute('placeholder', 'Saved');
  await expect(page.getByTestId('camera-password')).toHaveAttribute('placeholder', 'None saved');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the form fits', async ({ page }) => {
    await page.goto(at('/app/printers/1'));
    await page.getByTestId('camera-add').click();
    await shot(page, 'camera-add-phone');
    expect(await page.locator('.modal').evaluate((m) => m.scrollWidth <= m.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
