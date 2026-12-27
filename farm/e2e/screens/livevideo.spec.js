// Live video of an added camera where WebRTC gets an answer but never connects, as on a farm that is reached only
// through its proxy: the page has to move on to the HTTPS stream, and that one has to start.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const ORIGIN = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}`;

test('a WebRTC try that never connects lets go of the video, so the HTTPS stream starts', async ({ page }) => {
  await page.addInitScript(() => {
    // Answers with a stream, as go2rtc does, and then nothing arrives.
    window.RTCPeerConnection = class extends EventTarget {
      connectionState = 'connecting';
      iceGatheringState = 'complete';
      addTransceiver() {}
      async createOffer() { return { type: 'offer', sdp: 'v=0' }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async setRemoteDescription() { this.dispatchEvent(Object.assign(new Event('track'), { streams: [new MediaStream()] })); }
      close() {}
    };
  });
  await page.route('**/api/camera/webrtc/**', (r) => r.fulfill({ json: { type: 'answer', sdp: 'v=0' } }));
  const asked = [];
  await page.routeWebSocket(/\/api\/camera\/mse\//, (ws) => ws.onMessage((m) => asked.push(JSON.parse(m).type)));
  await page.goto(`${ORIGIN}${BASE}/app/printers/1`);
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.wrap video')].some((v) => v.srcObject))).toBe(true);
  // The page asks for video only once the browser opened the new source, which it never did under the old stream.
  await expect.poll(() => asked[0], { timeout: 20_000 }).toBe('mse');
  await expect(page.locator('.wrap .badge').first()).not.toHaveText('Live');
});
