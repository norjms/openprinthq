// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeStillNeeded, klipperPickOptions, klipperConsoleMacros, klipperToolRows } from '../src/lib/klipperControls.js';

const num = (v) => (v != null && v !== '' ? Number(v) : null);

// As the engine reports a Snapmaker U1: four tools, a white [led], a cavity
// sensor, bed mesh and no gantry or tilt levelling module.
const U1 = {
  light: 'led cavity_led', light_label: 'cavity_led (led)', light_source: 'auto',
  light_candidates: [{ key: 'led cavity_led', label: 'cavity_led (led)' }], light_needs_choice: false,
  chamber: 'temperature_sensor cavity', chamber_candidates: ['temperature_sensor cavity'],
  extruders: ['extruder', 'extruder1', 'extruder2', 'extruder3'],
  level: null, bed_mesh: true, input_shaper: true, z_offset_apply: 'Z_OFFSET_APPLY_ENDSTOP'
};

test('console quick buttons drop QUAD_GANTRY_LEVEL on a printer without it', () => {
  const m = klipperConsoleMacros(U1);
  assert.ok(!m.includes('QUAD_GANTRY_LEVEL'));
  assert.ok(m.includes('BED_MESH_CALIBRATE'));
  assert.ok(klipperConsoleMacros({ ...U1, level: { command: 'Z_TILT_ADJUST', label: 'Z Tilt Adjust' } }).includes('Z_TILT_ADJUST'));
});

test('one temperature row per tool, T1 onwards from tool1/tool1_target', () => {
  const rows = klipperToolRows(U1, { nozzle: 24, nozzle_target: 0, tool2: 200.5, tool2_target: 210 }, num);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => [r.badge, r.nozzle]), [['T0', 0], ['T1', 1], ['T2', 2], ['T3', 3]]);
  assert.equal(rows[2].cur, 200.5);
  assert.equal(rows[2].target, 210);
  assert.equal(rows[1].cur, null);
  assert.equal(klipperToolRows({ extruders: ['extruder'] }, {}, num), null);
});

test('settings picks: discovery default, every candidate, and none', () => {
  const opts = klipperPickOptions([{ key: 'led a', label: 'a (led)' }, { key: 'neopixel b', label: 'b (neopixel)' }], 'light');
  assert.deepEqual(opts.map((o) => o.value), ['', 'led a', 'neopixel b', 'none']);
  assert.deepEqual(klipperPickOptions(['temperature_sensor cavity'], 'chamber').map((o) => o.value), ['', 'temperature_sensor cavity', 'none']);
});

test('every axis counts as homed on its own', () => {
  assert.equal(homeStillNeeded('xyz'), '');
  assert.equal(homeStillNeeded('xy'), 'Z');
  assert.equal(homeStillNeeded(''), 'XYZ');
  assert.equal(homeStillNeeded(null), '');  // it has not said
});
