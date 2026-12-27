// Live video with go2rtc's own player on the farm's websocket: it asks both ways at once, the page says Live only once
// the picture moves, and it goes back to the last picture when the camera goes quiet, then to video again by itself.
// The test plays go2rtc's part, with a video the browser recorded itself (Chromium here plays no H.264).
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;

/** Six seconds of a moving picture as WebM, in the pieces a recorder makes of it. */
async function record(page) {
  const parts = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const g = c.getContext('2d'); let i = 0;
    const draw = setInterval(() => { g.fillStyle = `hsl(${(i += 7) % 360} 80% 50%)`; g.fillRect(0, 0, 320, 180); }, 50);
    const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm; codecs="vp8"' });
    const out = [];
    rec.ondataavailable = (e) => out.push(e.data);
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start(250);
    await new Promise((r) => setTimeout(r, 6000));
    rec.stop(); await done; clearInterval(draw);
    return Promise.all(out.filter((b) => b.size).map(async (b) => [...new Uint8Array(await b.arrayBuffer())]));
  });
  return parts.map((p) => Buffer.from(p));
}

test('live video moves, a quiet camera goes back to its last picture, and video comes back by itself', async ({ page }) => {
  test.setTimeout(90_000);
  const asked = []; let sockets = 0; let video = [];
  await page.routeWebSocket(/\/api\/camera\/mse\//, (ws) => {
    sockets += 1;
    ws.onMessage(async (m) => {
      const { type, value } = JSON.parse(m);
      if (type === 'mse') expect(value).not.toMatch(/mp4a|opus/);      // no sound
      if (!asked.includes(type)) asked.push(type);
      if (type !== 'mse') return;
      ws.send(JSON.stringify({ type: 'mse', value: 'video/webm; codecs="vp8"' }));
      for (const part of video) { ws.send(part); await new Promise((r) => setTimeout(r, 200)); }
    });
  });
  await page.goto(`${ORIGIN}${BASE}/app/printers/1`);
  const badge = page.locator('.wrap .badge').first();
  await expect.poll(() => asked.includes('mse') && asked.includes('webrtc/offer'), { timeout: 10_000 }).toBe(true);
  await expect(badge).not.toHaveText('Live');              // connected, and no picture yet
  expect(sockets).toBeLessThan(4);                         // one for the page, one for its Cameras panel at most
  video = await record(page);

  await page.reload();
  await expect(badge).toHaveText('Live', { timeout: 15_000 });
  const v = page.locator('.wrap video').first();
  await expect(v).toBeVisible();
  expect(await v.evaluate((x) => [x.muted, x.controls, x.videoWidth])).toEqual([true, false, 320]);
  const t = await v.evaluate((x) => x.currentTime);
  await expect.poll(() => v.evaluate((x) => x.currentTime)).toBeGreaterThan(t);

  await expect(badge).toHaveText('Snapshot', { timeout: 25_000 });   // the video ran out
  await expect(page.locator('.wrap img').first()).toBeVisible();
  await expect(badge).toHaveText('Live', { timeout: 25_000 });       // and it connected again
});

test("a printer's camera whose video clock runs slow goes to the engine's stream", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${ORIGIN}${BASE}/app/printers/1`);
  const video = await record(page);
  await page.routeWebSocket(/\/api\/camera\/mse\//, (ws) => {
    ws.onMessage(async (m) => {
      if (JSON.parse(m).type !== 'mse') return;
      ws.send(JSON.stringify({ type: 'mse', value: 'video/webm; codecs="vp8"' }));
      for (const part of video) { ws.send(part); await new Promise((r) => setTimeout(r, 900)); }    // a quarter second of video each
    });
  });
  await page.route('**/api/cameras', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    Object.assign(body.streams.find((c) => c.printer_id === 1), { vendor: 'bambu', live: true, engine: true, source: 'rtsps://192.0.2.1:322/streaming/live/1' });
    return r.fulfill({ response: res, json: body });
  });
  await page.route(/\/printers\/1\/camera\/stream/, (r) => r.continue({ url: r.request().url().replace(/stream\?.*/, 'snapshot') }));
  await page.reload();
  await expect(page.locator('.feed-bg ophq-camera video')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.feed-bg img.mjpeg')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.feed-bg ophq-camera')).toHaveCount(0);
  await expect(page.locator('.feed-bg .badge')).toHaveText('Live');
});
