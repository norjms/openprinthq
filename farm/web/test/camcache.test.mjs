// The last frame of each camera, kept in the browser: whose it is, and when it is forgotten.
// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  get length() { return store.size; },
  key: (i) => [...store.keys()][i] ?? null,
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL() { return `data:image/jpeg;${this.width}x${this.height}`; } }) };
const { readFrame, lastFrameOf, writeFrame, keepFrames } = await import('../src/lib/camcache.js');
const cam = (printer_id, stream_name, enabled = true) => ({ printer_id, stream_name, enabled });

test('a still and a playing video are both kept, small', () => {
  store.clear();
  assert.equal(writeFrame('p3_c4', { videoWidth: 2560, videoHeight: 1440 }, 3), true);
  assert.equal(readFrame('p3_c4').d, 'data:image/jpeg;640x360');
  assert.equal(writeFrame('p8', { naturalWidth: 320, naturalHeight: 240 }, 8), true);
  assert.equal(readFrame('p8').d, 'data:image/jpeg;320x240');
  assert.equal(writeFrame('p9', { videoWidth: 0, videoHeight: 0 }, 9), false, 'a video without a picture');
});

test("before the camera list is known, a printer shows its own newest frame and nobody else's", () => {
  assert.equal(lastFrameOf('3').d, 'data:image/jpeg;640x360');
  assert.equal(lastFrameOf(1), null);
});

test('the frame of a removed or switched-off camera goes, the picked camera stays picked', () => {
  store.set('ophq_cam_choice_3', 'p3_c4');
  keepFrames(null);
  assert.ok(readFrame('p3_c4'), 'no list: nothing is forgotten');
  keepFrames([cam(8, 'p8'), cam(3, 'p3_c4', false)]);
  assert.equal(readFrame('p3_c4'), null);
  assert.ok(readFrame('p8'));
  assert.equal(store.get('ophq_cam_choice_3'), 'p3_c4');
});
