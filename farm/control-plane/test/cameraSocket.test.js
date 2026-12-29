// The live view's websocket: what a browser may say to go2rtc.
// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { playerMessage } from '../src/cameraSocket.js';

test("only what go2rtc's player says goes through", () => {
  assert.deepEqual(playerMessage('{"type":"mse","value":"avc1.640029"}'), { type: 'mse', value: 'avc1.640029' });
  assert.deepEqual(playerMessage(Buffer.from('{"type":"mjpeg"}')), { type: 'mjpeg', value: '' });
  assert.deepEqual(playerMessage(JSON.stringify({ type: 'webrtc/offer', value: 'x'.repeat(9000) })).type, 'webrtc/offer', 'an offer is longer than 4 KB');
  for (const bad of ['', 'null', '[]', '{"type":"hls"}', '{"type":"webrtc","value":"rtsp://x"}', '{"type":"mse","value":{"src":"exec:id"}}', 'x'.repeat(70000)]) {
    assert.equal(playerMessage(bad), null, bad.slice(0, 40));
  }
  assert.equal(playerMessage('{"type":"mse"}', true), null, 'nothing binary');
});
