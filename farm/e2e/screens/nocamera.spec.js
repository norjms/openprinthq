// A printer with no camera (MK4S-01 in fixtures.mjs): every page that would show its picture says so once and stays
// still, and nothing asks for a picture, a stream or a WebRTC session of it. Its neighbors keep their cameras.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;
const at = (r) => ORIGIN + BASE + r;

/** Every request for a camera of printer `id`, from now on. */
function cameraRequests(page, id) {
  const seen = [];
  const re = new RegExp(`/printers/${id}/camera/|/api/camera/(webrtc|mse)/${id}\\b|frame\\.jpeg\\?src=printer_${id}\\b`);
  page.on('request', (r) => { if (re.test(r.url())) seen.push(r.url()); });
  page.on('websocket', (w) => { if (re.test(w.url())) seen.push(w.url()); });
  return seen;
}

test('the Printers page says No camera on its card and leaves it alone', async ({ page }) => {
  await page.clock.install();
  const none = cameraRequests(page, 2);
  const other = cameraRequests(page, 4);
  await page.goto(at('/app/printers'));
  await expect(page.getByText('No camera', { exact: true })).toHaveCount(1);
  await expect(page.getByAltText('V24-01 camera')).toBeVisible();
  await page.clock.runFor(6 * 60_000);          // six minute ticks, and the shell's five-minute warm-up
  await expect(page.getByText('No camera', { exact: true })).toHaveCount(1);
  expect(none).toEqual([]);
  expect(other.length).toBeGreaterThan(3);
});

test('its own page has no live view, and says so', async ({ page }) => {
  await page.clock.install();
  const none = cameraRequests(page, 2);
  await page.goto(at('/app/printers/2'));
  await expect(page.locator('.live-pill')).toHaveText('No camera');
  await expect(page.locator('.feed-bg img, .feed-bg video')).toHaveCount(0);
  await expect(page.getByText('No cameras for this printer yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Camera tab' })).toHaveCount(0);
  await page.clock.runFor(6 * 60_000);
  await expect(page.locator('.live-pill')).toHaveText('No camera');
  expect(none).toEqual([]);
});

test('its camera tab says so too', async ({ page }) => {
  const none = cameraRequests(page, 2);
  await page.goto(at('/app/printers/2/camera'), { waitUntil: 'networkidle' });
  await expect(page.getByText('This printer has no camera.')).toBeVisible();
  expect(none).toEqual([]);
});

test('a camera added elsewhere shows up on the open page', async ({ page }) => {
  let added = false;
  await page.route('**/api/cameras', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    if (added) body.streams.push({ ...body.streams[0], id: 9, kind: 'extra', printer_id: 2, stream_name: 'printer_2_c9', live: false });
    return r.fulfill({ response: res, json: body });
  });
  await page.clock.install();
  await page.goto(at('/app/printers/2'));
  await expect(page.locator('.live-pill')).toHaveText('No camera');
  added = true;
  await page.clock.runFor(61_000);
  await expect(page.locator('.live-pill')).toHaveText('Live view');
  await expect(page.locator('.feed-bg img')).toBeVisible();
});

test('a camera that stops answering keeps its live view and comes back on its own', async ({ page }) => {
  let down = true;
  await page.route(/\/printers\/1\/camera\/|\/api\/cameras\/frame\.jpeg|\/api\/camera\/webrtc/, (r) => (down
    ? r.fulfill({ status: 503, json: { detail: 'camera busy' } }) : r.fallback()));
  await page.clock.install();
  await page.goto(at('/app/printers/1'));
  await expect(page.locator('.live-pill')).toHaveText('Camera not answering');
  down = false;
  await page.clock.runFor(61_000);
  await expect(page.locator('.live-pill')).toHaveText('Live view');
});

test('a webcam the engine holds plays its stream at once, not a still a minute', async ({ page }) => {
  // A Snapmaker U1: MJPEG over HTTP, which no browser plays as WebRTC or MSE video.
  await page.route('**/api/cameras', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    Object.assign(body.streams.find((c) => c.printer_id === 4), { vendor: 'klipper', live: true, engine: true, source: 'http://192.0.2.24/webcam/stream.mjpg' });
    return r.fulfill({ response: res, json: body });
  });
  await page.route(/\/printers\/4\/camera\/stream/, (r) => r.continue({ url: r.request().url().replace(/stream\?.*/, 'snapshot') }));
  await page.goto(at('/app/printers/4'));
  await expect(page.locator('.feed-bg img.mjpeg')).toBeVisible({ timeout: 5_000 });
  await expect(page.locator('.feed-bg .badge')).toHaveText('Live');
});

test('a stream that breaks while it plays goes back to stills and comes back live on its own', async ({ page, request }, info) => {
  // The engine restarting, or the network changing under an open page: Chrome blanks the picture and fires no event.
  const id = `${info.testId}-${info.repeatEachIndex}-${info.retry}`;
  const cut = async () => (await (await request.get(at(`/api/test/break?id=${id}`))).json()).opened;
  await page.route('**/api/cameras', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    Object.assign(body.streams.find((c) => c.printer_id === 4), { vendor: 'klipper', live: true, engine: true, source: 'http://192.0.2.24/webcam/stream.mjpg' });
    return r.fulfill({ response: res, json: body });
  });
  await page.route(/\/printers\/4\/camera\/stream/, (r) => r.continue({ url: at(`/api/test/stream?id=${id}`) }));
  await page.goto(at('/app/printers/4'));
  const badge = page.locator('.feed-bg .badge');
  await expect(badge).toHaveText('Live');
  await page.waitForTimeout(1500);
  expect(await cut()).toBe(1);                    // a stream that plays is left alone
  await expect(badge).toHaveText('Snapshot', { timeout: 3_000 });
  await expect(page.locator('.feed-bg img')).toBeVisible();
  await expect(badge).toHaveText('Live', { timeout: 8_000 });
  await expect(page.locator('.live-pill')).toHaveText('Live view');
  expect(await cut()).toBe(2);
});
