import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_SORTS, fits, flatFolders, fmtTime, jobName, jobsFor, newest, rowsOf } from '../src/lib/fileTable.js';
import { sortRows } from '../src/lib/queueTable.js';

const folders = flatFolders([{ id: 1, name: 'Parts', children: [{ id: 2, name: 'Brackets', can_write: false }] }, { id: 3, name: 'Partsbin' }]);
const rows = rowsOf([
  { id: 10, filename: 'Bracket v2.gcode.3mf', folder_id: 2, sliced_for_model: 'H2D', print_time_seconds: 7500, filament_used_grams: 40, file_size: 10, created_at: '2026-12-02', tags: [{ id: 5, name: 'Shop' }], has_notes: true },
  { id: 11, filename: 'Vase.stl', folder_id: 3, file_size: 30, created_at: '2026-12-01' },
  { id: 12, filename: 'Clip.gcode', folder_id: null, print_time_seconds: 60, file_size: 20, created_at: '2026-12-03' }
], folders);

test('files in folders below folders are there, with their path', () => {
  assert.deepEqual(folders.map((f) => [f.path, f.readonly]), [['Parts', false], ['Parts / Brackets', true], ['Partsbin', false]]);
  assert.deepEqual(rows.map((f) => f.path), ['Parts / Brackets', 'Partsbin', '']);
  assert.deepEqual(rows.filter((f) => fits(f, { folder: 'Parts' })).map((f) => f.id), [10]);
});

test('the search looks at the name, folder, tags and printer', () => {
  const ids = (o) => rows.filter((f) => fits(f, o)).map((f) => f.id);
  assert.deepEqual(ids({ find: 'h2d brackets' }), [10]);
  assert.deepEqual(ids({ find: 'shop' }), [10]);
  assert.deepEqual(ids({ tags: [5] }), [10]);
  assert.deepEqual(ids({ tags: [5, 6] }), []);
  assert.deepEqual(ids({ which: 'sliced' }), [10, 12]);
});

test('columns sort, and files that do not say go last', () => {
  const by = (o) => sortRows(rows, o, FILE_SORTS, newest).map((f) => f.id);
  assert.deepEqual(by([]), [12, 10, 11]);
  assert.deepEqual(by([{ by: 'time', down: true }]), [10, 12, 11]);
  assert.deepEqual(by([{ by: 'size', down: false }]), [10, 12, 11]);
  assert.equal(fmtTime(7500), '2 h 5 min');
  assert.equal(fmtTime(null), '');
});

test('a newer version of a file finds the jobs that wait with the old one', () => {
  assert.equal(jobName('Bracket_v2 (1).gcode.3mf'), 'bracket');
  assert.equal(jobName('Bracket-rev3-final.gcode'), 'bracket');
  assert.equal(jobName('V60 stand.stl'), 'stand');
  const queue = [
    { id: 1, status: 'pending', library_file_id: 9, library_file_name: 'Vase.gcode.3mf', position: 1 },
    { id: 2, status: 'pending', library_file_id: 8, library_file_name: 'Bracket.gcode.3mf', position: 2 },
    { id: 3, status: 'printing', library_file_id: 8, library_file_name: 'Bracket.gcode.3mf' },
    { id: 4, status: 'pending', library_file_id: 10, library_file_name: 'Bracket v2.gcode.3mf' },
    { id: 5, status: 'pending', library_file_id: 7, library_file_name: 'Bracket.gcode.3mf', variants: [{}] }
  ];
  assert.deepEqual(jobsFor(rows[0], queue).map((x) => [x.q.id, x.same]), [[2, true], [1, false]]);
});
