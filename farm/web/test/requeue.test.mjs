// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRequeue, checkBody, elsewhere, failure, notClear, requeueBody } from '../src/lib/requeue.js';

const FAILED = { id: 12, status: 'failed', printer_id: 10, library_file_id: 60, library_file_name: 'Test.gcode.3mf', archive_id: 120, sliced_for_model: 'H2C', nozzle_diameter: 0.6,
  bed_type: 'High Temp Plate', filament_type: 'PETG, PLA', plate_id: null, priority: 50, timelapse: false, use_ams: true, bed_levelling: 'auto', ams_mapping: [8, 1], filament_confirmed: false, error_message: null };

test('a failed job is queued again as it was, first in line, and its spools are matched anew', () => {
  const b = requeueBody(FAILED);
  assert.deepEqual([b.library_file_id, b.printer_id, b.insert_at_top, b.ams_mapping, b.archive_id, b.manual_start, b.timelapse], [60, 10, true, undefined, undefined, undefined, false]);
  assert.deepEqual(requeueBody({ ...FAILED, filament_confirmed: true }).ams_mapping, [8, 1]);
  assert.equal(requeueBody({ ...FAILED, library_file_name: null }).archive_id, 120);
});

test('a job for any printer of a model stays one, and one that moves takes nothing of its old printer along', () => {
  const any = requeueBody({ ...FAILED, target_model: 'H2C' });
  assert.deepEqual([any.target_model, any.printer_id], ['H2C', undefined]);
  const moved = requeueBody({ ...FAILED, filament_confirmed: true, nozzle_rack_choice: { 1: 2 }, target_model: 'H2C' }, 4);
  assert.deepEqual([moved.printer_id, moved.ams_mapping, moved.nozzle_rack_choice, moved.target_model], [4, undefined, undefined, undefined]);
  assert.deepEqual([requeueBody(FAILED, null, true).manual_start, requeueBody(FAILED, null, true).insert_at_top], [true, undefined]);
});

test('only a job that ended without a good print can be queued again', () => {
  assert.deepEqual(['failed', 'cancelled', 'completed', 'printing', 'pending'].map((status) => canRequeue({ ...FAILED, status })), [true, true, false, false, false]);
  assert.equal(canRequeue({ status: 'failed' }), false);
});

test('why it failed is said in words, and bare codes stay out while there are any', () => {
  const m = '[0C00-0100-0002-0015]; [0C00-0100-0002-0014] Nozzle Camera is malfunctioning.; [0700-5700-0001-0004]; [07028028] Failed to feed filament to the extruder. Possible causes include tangled filament.';
  assert.deepEqual(failure(m).map((x) => x.code), ['07028028', '0C00-0100-0002-0014']);
  assert.match(failure(m)[0].text, /^Failed to feed filament/);
  assert.deepEqual(failure('[0C00-0100-0002-0015]'), [{ code: '0C00-0100-0002-0015', text: 'The printer gave only a code (0C00-0100-0002-0015)' }]);
  assert.deepEqual(failure('The upload failed twice.'), [{ code: null, text: 'The upload failed twice.' }]);
  assert.deepEqual(failure(null), []);
});

test('every other printer says whether it can take the file, and why not', () => {
  const kinds = [{ id: 10, kind: 'bambu' }, { id: 4, kind: 'bambu' }, { id: 1, kind: 'bambu' }, { id: 3, kind: 'prusalink' }, { id: 5, kind: 'bambu' }];
  const rows = elsewhere(FAILED, [
    { printer_id: 10, name: 'H2C', model: 'H2C', reasons: [] }, { printer_id: 1, name: 'H2D', model: 'H2D', reasons: ['busy', 'file sliced for H2C'] },
    { printer_id: 3, name: 'MK4S', model: null, reasons: [] }, { printer_id: 4, name: 'H2C two', model: 'H2C', reasons: ['plate not cleared'] },
    { printer_id: 5, name: 'H2C three', model: 'H2C', reasons: ['needs a 0.6mm nozzle (has 0.4mm)', 'missing filament: PETG'] }], kinds);
  assert.deepEqual(rows.map((r) => [r.name, r.ok, r.reslice]), [['H2C two', true, false], ['H2C three', false, false], ['H2D', false, true], ['MK4S', false, true]]);
  assert.deepEqual([rows[0].waits, rows[1].why, rows[3].why], ['plate not cleared', 'It needs a 0.6 mm nozzle (has 0.4 mm). It has no PETG.', 'It was sliced for the H2C.']);
  assert.deepEqual(checkBody(FAILED).filament_types, ['PETG', 'PLA']);
});

test('a printer whose plate is not marked clear is asked about before a job goes there', async () => {
  const printers = [{ id: 10, name: 'H2C', model: 'H2C' }, { id: 4, name: 'H2C two', model: 'H2C' }, { id: 1, name: 'H2D', model: 'H2D' }];
  const statusOf = async (id) => { if (id === 1) throw new Error('offline'); return { awaiting_plate_clear: id === 10 }; };
  const names = async (...a) => (await notClear(...a)).map((p) => p.name);
  assert.deepEqual(await names(FAILED, printers, statusOf), ['H2C']);
  assert.deepEqual(await names(FAILED, printers, statusOf, 4), []);
  assert.deepEqual(await names({ ...FAILED, printer_id: null, target_model: 'H2C' }, printers, statusOf), ['H2C']);
  assert.deepEqual(await names(FAILED, printers, statusOf, 1), ['H2D']);              // can't be read: it is asked, not assumed
});
