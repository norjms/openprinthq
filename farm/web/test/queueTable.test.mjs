// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternateFor, chosenText, filamentNames, fmtWeight, heldText, madeFor, nextOrder, placeJob, queueOrder, readOrder, shareOut, sortRows, waitingText } from '../src/lib/queueTable.js';
import { duplicateBody } from '../src/lib/requeue.js';

const ROWS = [
  { id: 1, position: 1, name: 'Bin 10', printer: 'H2D', timeSec: 600, grams: null, priority: 50 },
  { id: 2, position: 2, name: 'Bin 9', printer: 'A1', timeSec: 300, grams: 20, priority: 50 },
  { id: 3, position: 3, name: 'arm', printer: 'H2D', timeSec: 300, grams: 5, priority: 75 }
];
const ids = (o) => sortRows(ROWS, o).map((q) => q.id);

test('rows sort by one column or several, numbers in names as numbers, and nothing known goes last', () => {
  assert.deepEqual(ids([]), [3, 1, 2]);      // the higher priority starts first
  assert.deepEqual(ids([{ by: 'job', down: false }]), [3, 2, 1]);
  assert.deepEqual(ids([{ by: 'printer', down: false }, { by: 'time', down: false }]), [2, 3, 1]);
  assert.deepEqual(ids([{ by: 'time', down: true }]), [1, 3, 2]);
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

test('the queue reads in the order the farm starts the jobs', () => {
  const all = [
    { id: 1, position: 1, status: 'completed', priority: 50 }, { id: 2, position: 2, status: 'pending', priority: 50 }, { id: 3, position: 9, status: 'pending', priority: 100 },
    { id: 4, position: 4, status: 'printing', priority: 25 }, { id: 5, position: 1, status: 'pending', priority: 50 }, { id: 6, position: 3, status: 'failed', priority: 100 }
  ];
  assert.deepEqual(all.sort(queueOrder).map((q) => q.id), [4, 3, 5, 2, 6, 1]);
});

test('a job moved among jobs of another priority takes theirs, and keeps its own where that fits', () => {
  const w = [[1, 75], [2, 75], [3, 50], [4, 50]].map(([id, priority], i) => ({ id, priority, position: i + 1, status: 'pending' }));
  const order = (x) => x.items.map((i) => i.id);
  const up = placeJob(w, 4, 1);
  assert.deepEqual([order(up), up.priority], [[4, 1, 2, 3], 75]);
  const within = placeJob(w, 4, 3);
  assert.deepEqual([order(within), within.priority], [[1, 2, 4, 3], null]);
  const edge = placeJob(w, 1, 3);                 // to the end of the high ones: still high
  assert.deepEqual([order(edge), edge.priority], [[2, 1, 3, 4], null]);
  const down = placeJob(w, 1, 4, true);
  assert.deepEqual([order(down), down.priority], [[2, 3, 4, 1], 50]);
  assert.deepEqual(down.items.map((i) => i.position), [1, 2, 3, 4]);
  assert.equal(placeJob(w, 9, 1), null);
});

test('Auto-assign gives a job only to a printer that can take it, and says why the others stay', () => {
  const p = (printer_id, name, ...reasons) => ({ printer_id, name, reasons });
  const { sent, left } = shareOut([
    { id: 1, name: 'a', timeSec: 100, checks: [p(1, 'MK4S', 'File sliced for H2D, printer is MK4S'), p(2, 'H2D', 'Busy'), p(3, 'H2D-2')] },
    { id: 2, name: 'b', timeSec: 100, checks: [p(2, 'H2D', 'Busy'), p(3, 'H2D-2')] },
    { id: 3, name: 'c', checks: [p(1, 'MK4S', 'Offline'), p(2, 'H2D', 'Busy', 'Missing filament: ASA')] },
    { id: 4, name: 'd', checks: [] }
  ], { 2: 50 });
  assert.deepEqual(sent.map((s) => [s.job.id, s.printer.name]), [[1, 'H2D-2'], [2, 'H2D']]);
  assert.deepEqual(left.map((x) => x.why), ['MK4S: Offline; H2D: Missing filament: ASA', 'no printer is of the model it was sliced for']);
});

test('a job the farm held says why, one a person held says nothing', () => {
  const q = { status: 'pending', manual_start: true };
  assert.equal(heldText(q), '');
  assert.equal(heldText({ ...q, filament_short: true }), 'The farm held it: the filament on its printer is not enough for it.');
  assert.equal(heldText({ ...q, waiting_reason: 'Offline: P1S' }), 'The farm held it. P1S is offline.');
  assert.equal(heldText({ status: 'pending', waiting_reason: 'Offline: P1S' }), '');
});
