// The last picture of an added camera stays up until a new one arrives, on the Printers page and on the printer's own
// page, and goes when the camera is removed. MK4S-01 (printer 2) has only an added camera, which the engine knows
// nothing of: asking the engine for its picture gave a 404 and an empty tile.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;
const at = (r) => ORIGIN + BASE + r;
const ADDED = { id: 4, stream_name: 'printer_2_c4', kind: 'extra', vendor: 'prusalink', printer_id: 2, printer_name: 'MK4S-01',
  camera_name: 'Chamber Cam', enabled: true, state: 'ONLINE', live: false, engine: false, source: 'rtsp://192.0.2.4/s' };

test('the last picture of an added camera shows until a new one arrives', async ({ page }) => {
  let list = 'with'; let frames = 'up';
  const engine = [];
  await page.route('**/api/cameras', async (r) => {
    if (list === 'down') return r.fulfill({ status: 502, json: { error: 'engine unreachable' } });
    if (list === 'never') return undefined;
    const res = await r.fetch();
    const body = await res.json();
    if (list === 'with') body.streams.push(ADDED);
    return r.fulfill({ response: res, json: body });
  });
  await page.route(/\/api\/cameras\/frame\.jpeg\?src=printer_2_c4/, (r) => (frames === 'up' ? r.continue() : undefined));
  await page.route(/\/printers\/2\/camera\/snapshot/, (r) => { engine.push(r.request().url()); return r.fulfill({ status: 404, json: {} }); });
  const tile = page.getByAltText('MK4S-01 camera');

  await page.goto(at('/app/printers'));
  await expect(tile).toHaveAttribute('src', /frame\.jpeg\?src=printer_2_c4/);
  expect(engine).toEqual([]);

  frames = 'slow';                       // the camera takes its time
  await page.reload();
  await expect(tile).toHaveAttribute('src', /^data:image\/jpeg/);
  await page.goto(at('/app/printers/2'));
  await expect(page.locator('.feed-bg img')).toHaveAttribute('src', /^data:image\/jpeg/);

  list = 'never';                        // the camera list has not come yet
  await page.goto(at('/app/printers'));
  await expect(tile).toHaveAttribute('src', /^data:image\/jpeg/);
  await page.goto(at('/app/printers/2'));
  await expect(page.locator('.feed-bg img')).toHaveAttribute('src', /^data:image\/jpeg/);
  expect(engine).toEqual([]);

  list = 'down';                         // the hub is starting
  await page.goto(at('/app/printers'));
  await expect(tile).toHaveAttribute('src', /^data:image\/jpeg/);

  list = 'without';                      // removed
  await page.goto(at('/app/printers'));
  await expect(page.getByText('No camera', { exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('printer_2')))).toEqual([]);
});
