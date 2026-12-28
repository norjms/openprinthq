import test from 'node:test';
import assert from 'node:assert/strict';
import { FIT, MAX_ZOOM, kept, panBy, zoomAt } from '../src/lib/zoom.js';

test('zooming keeps the point under the pointer where it is', () => {
  const v = zoomAt(FIT, 800, 400, 200, 100, 2);
  assert.deepEqual(v, { scale: 2, x: -200, y: -100 });
  assert.deepEqual(zoomAt(v, 800, 400, 200, 100, 1), { scale: 1, x: 0, y: 0 });
});

test('the picture always covers the box', () => {
  assert.deepEqual(panBy({ scale: 2, x: -200, y: -100 }, 800, 400, 5000, -5000), { scale: 2, x: 0, y: -400 });
  assert.deepEqual(kept({ scale: 0.2, x: 40, y: 40 }, 800, 400), { scale: 1, x: 0, y: 0 });
  assert.equal(zoomAt(FIT, 800, 400, 0, 0, 100).scale, MAX_ZOOM);
});
