// The live view's websocket: what a browser may say to go2rtc, and a camera behind a connector.
// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { playerMessage, withCandidates, connectorSession } from '../src/cameraSocket.js';

const SDP = 'v=0\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:1\r\n';

test("only what go2rtc's player says goes through", () => {
  assert.deepEqual(playerMessage('{"type":"mse","value":"avc1.640029"}'), { type: 'mse', value: 'avc1.640029' });
  assert.deepEqual(playerMessage(Buffer.from('{"type":"mjpeg"}')), { type: 'mjpeg', value: '' });
  assert.deepEqual(playerMessage(JSON.stringify({ type: 'webrtc/offer', value: 'x'.repeat(9000) })).type, 'webrtc/offer', 'an offer is longer than 4 KB');
  for (const bad of ['', 'null', '[]', '{"type":"hls"}', '{"type":"webrtc","value":"rtsp://x"}', '{"type":"mse","value":{"src":"exec:id"}}', 'x'.repeat(70000)]) {
    assert.equal(playerMessage(bad), null, bad.slice(0, 40));
  }
  assert.equal(playerMessage('{"type":"mse"}', true), null, 'nothing binary');
});

test('candidates go at the end of the first media section, and only candidates', () => {
  const out = withCandidates(SDP, ['candidate:1 1 udp 1 192.0.2.7 5000 typ host', 'candidate:2\r\na=evil', 'nonsense']);
  assert.equal(out, SDP.replace('a=mid:0\r\n', 'a=mid:0\r\na=candidate:1 1 udp 1 192.0.2.7 5000 typ host\r\n'));
  assert.equal(withCandidates('v=0\r\nm=video 9 X 96\r\n', ['candidate:1']), 'v=0\r\nm=video 9 X 96\r\na=candidate:1\r\n');
});

const page = () => Object.assign(new EventEmitter(), { readyState: 1, out: [], send(m) { this.out.push(JSON.parse(m)); },
  say(type, value) { this.emit('message', Buffer.from(JSON.stringify({ type, value })), false); } });
const settled = () => new Promise((r) => setTimeout(r, 30));

test('a camera behind a connector gets one offer with its candidates, and its answer comes back', async () => {
  const s = page(); const asked = [];
  connectorSession(s, async (sdp) => { asked.push(sdp); return 'v=0 answer'; });
  s.say('mse', 'avc1');
  s.say('webrtc/offer', SDP);
  s.say('webrtc/candidate', 'candidate:1');
  await settled();
  assert.equal(asked.length, 0, 'waits for the last candidate');
  s.say('webrtc/candidate', '');
  await settled();
  assert.equal(asked.length, 1);
  assert.match(asked[0], /a=candidate:1\r\n/);
  assert.deepEqual(s.out, [{ type: 'error', value: 'mse: this camera plays over WebRTC only' }, { type: 'webrtc/answer', value: 'v=0 answer' }]);
});

test('it does not wait for candidates for ever, and an error reaches the player', async () => {
  const s = page();
  connectorSession(s, async () => { throw new Error('connector offline'); }, { gatherMs: 5 });
  s.say('webrtc/offer', SDP);
  await settled();
  assert.deepEqual(s.out, [{ type: 'error', value: 'webrtc/offer: connector offline' }]);
});
