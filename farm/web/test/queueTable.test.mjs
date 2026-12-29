// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternateFor, chosenText, filamentNames, fmtWeight, madeFor, nextOrder, readOrder, sortRows, waitingText } from '../src/lib/queueTable.js';
import { duplicateBody } from '../src/lib/requeue.js';

const ROWS = [
  { id: 1, position: 1, name: 'Bin 10', printer: 'H2D', timeSec: 600, grams: null, priority: 50 },
  { id: 2, position: 2, name: 'Bin 9', printer: 'A1', timeSec: 300, grams: 20, priority: 50 },
  { id: 3, position: 3, name: 'arm', printer: 'H2D', timeSec: 300, grams: 5, priority: 75 }
];
const ids = (o) => sortRows(ROWS, o).map((q) => q.id);

test('rows sort by one column or several, numbers in names as numbers, and nothing known goes last', () => {
  assert.deepEqual(ids([]), [1, 2, 3]);
  assert.deepEqual(ids([{ by: 'job', down: false }]), [3, 2, 1]);
  assert.deepEqual(ids([{ by: 'printer', down: false }, { by: 'time', down: false }]), [2, 3, 1]);
  assert.deepEqual(ids([{ by: 'time', down: true }]), [1, 2, 3]);
  assert.deepEqual([ids([{ by: 'weight', down: false }]), ids([{ by: 'weight', down: true }])], [[3, 2, 1], [2, 3, 1]]);
});

test('a click sorts up, down and back; Shift adds a column', () => {
  const up = nextOrder([], 'time'), down = nextOrder(up, 'time');
  assert.deepEqual([up, down, nextOrder(down, 'time')], [[{ by: 'time', down: false }], [{ by: 'time', down: true }], []]);
  assert.deepEqual(nextOrder(up, 'job'), [{ by: 'job', down: false }]);
  const two = nextOrder(down, 'job', true);
  assert.deepEqual(two, [{ by: 'time', down: true }, { by: 'job', down: false }]);
  assert.deepEqual(nextOrder(two, 'time', true), [{ by: 'job', down: false }]);
  assert.deepEqual(readOrder([{ by: 'time', down: 1 }, { by: 'nope' }, null]), [{ by: 'time', down: true }]);
  assert.deepEqual(readOrder('x'), []);
});

test('weights and filaments read as a person says them', () => {
  assert.deepEqual([fmtWeight(null), fmtWeight(4.24), fmtWeight(86.4), fmtWeight(1250)], ['', '4.2 g', '86 g', '1.25 kg']);
  assert.deepEqual(filamentNames({ filaments: [{ name: 'Bambu PLA Basic', color: '#FF0000FF' }, { name: null, type: 'PETG', color: '' }] }), [{ name: 'Bambu PLA Basic', color: '#FF0000' }, { name: 'PETG', color: null }]);
  assert.deepEqual(filamentNames({ filament_type: 'PLA, PLA, PETG' }).map((x) => x.name), ['PLA', 'PETG']);
});

test('the reason a job waits is the real one, in sentences', () => {
  const say = (waiting_reason, status = 'pending') => waitingText({ status, waiting_reason });
  assert.equal(say('Busy: X1C-01, X1C-02 | Offline: P1S'), 'X1C-01, X1C-02 are printing. P1S is offline.');
  assert.equal(say('Hardware: X1C (needs a 0.6mm nozzle (has 0.4mm))'), 'X1C needs a 0.6 mm nozzle, it has 0.4 mm.');
  assert.equal(say('Waiting for plate confirmation'), 'Waiting for plate confirmation.');
  assert.deepEqual([say(null), say('Busy: X', 'printing')], ['', '']);
});

test('why the queue took a printer is said until the job has ended', () => {
  const why = 'Fewer failed PLA prints: 1 of 41 here, 15 of 45 on X1C-1.';
  const say = (status, chosen_because = why) => chosenText({ status, chosen_because });
  assert.deepEqual([say('pending'), say('printing'), say('completed'), say('printing', null)], [why, why, '', '']);
});

test('a job finds its file for another printer', () => {
  const g = { members: [{ library_file_id: 1, target_model: 'H2D' }, { library_file_id: 2, target_model: 'X1C' }] };
  assert.equal(alternateFor(g, 'Bambu Lab X1C').library_file_id, 2);
  assert.equal(alternateFor(g, 'MK4S'), null);
  assert.equal(alternateFor(null, 'X1C'), null);
  assert.deepEqual([madeFor({ sliced_for_model: 'H2D' }, 'H2D'), madeFor({ sliced_for_model: 'H2D' }, 'H2D Pro'), madeFor({}, '')], [true, false, false]);
});

test('a copy of a waiting job waits behind the others, held when the first one is, and keeps its note', () => {
  const q = { id: 5, status: 'pending', printer_id: 3, library_file_id: 60, library_file_name: 'x', manual_start: true, note: 'matte side up', filament_confirmed: true, ams_mapping: [1], priority: 75 };
  const b = duplicateBody(q);
  assert.deepEqual([b.printer_id, b.manual_start, b.note, b.ams_mapping, b.insert_at_top, b.priority], [3, true, 'matte side up', [1], undefined, 75]);
  assert.equal(duplicateBody({ ...q, manual_start: false }).manual_start, undefined);
});
