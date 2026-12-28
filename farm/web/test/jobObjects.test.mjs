import test from 'node:test';
import assert from 'node:assert/strict';
import { leftOut, startsPicked } from '../src/lib/jobObjects.js';
import { requeueBody } from '../src/lib/requeue.js';

const plate = [{ id: 3, skipped: false }, { id: 5, skipped: true }, { id: 9, skipped: false }];

test('a waiting job shows what it prints, a finished one what it skipped', () => {
  assert.deepEqual(startsPicked(plate, false), [3, 9]);
  assert.deepEqual(startsPicked(plate, true), [5]);
  assert.deepEqual(startsPicked(plate.map((o) => ({ ...o, skipped: false })), true), [3, 5, 9]);
  assert.deepEqual(leftOut(plate, [5]), [3, 9]);
  assert.deepEqual(leftOut(null, []), []);
});

test('a job queued again leaves out what it is told, or what it left out before', () => {
  const q = { id: 1, status: 'completed', printer_id: 2, library_file_id: 4, skip_objects: [3] };
  assert.deepEqual(requeueBody(q).skip_objects, [3]);
  assert.deepEqual(requeueBody({ ...q, skip_objects: [9] }).skip_objects, [9]);
  assert.equal('skip_objects' in requeueBody({ ...q, skip_objects: null }), false);
});
