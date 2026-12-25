// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { short, newForm, valueOf, setValue, placeholder, body, onScreens, matches, ownCount } from '../src/lib/filaments.js';

const H = 'Bambu Lab H2C', U = 'Snapmaker U1';
const defaults = { models: { [H]: { settings: { nozzle_temperature: '220', fan_max_speed: '100', filament_max_volumetric_speed: '12', hf: { filament_max_volumetric_speed: '20' } } }, [U]: { settings: { nozzle_temperature: '215', fan_max_speed: '100', hf: {} } } } };

test('an empty box shows what is used instead', () => {
  const f = newForm({});
  assert.equal(f.type, 'PLA');
  assert.equal(placeholder(f, defaults, '', 'fan_max_speed'), '100');
  assert.equal(placeholder(f, defaults, '', 'nozzle_temperature'), 'varies');
  assert.equal(placeholder(f, defaults, H, 'filament_max_volumetric_speed', true), '20');
  setValue(f, '', 'nozzle_temperature', '210');
  assert.equal(placeholder(f, defaults, H, 'nozzle_temperature'), '210');
  assert.equal(placeholder(f, defaults, '', 'nozzle_temperature', true), '210');
  assert.equal(placeholder(f, null, '', 'nozzle_temperature'), '');
});

test('only what was filled in is saved, printer by printer', () => {
  const f = newForm({ vendor: 'A', name: 'B', type: 'PLA' });
  setValue(f, '', 'filament_max_volumetric_speed', '18');
  setValue(f, '', 'filament_max_volumetric_speed', '30', true);
  setValue(f, H, 'nozzle_temperature', '225');
  setValue(f, U, 'nozzle_temperature', '225');
  setValue(f, U, 'nozzle_temperature', '');
  assert.equal(valueOf(f, H, 'nozzle_temperature'), '225');
  assert.equal(ownCount(f.printers[U]), 0);
  assert.deepEqual(body(f), { vendor: 'A', name: 'B', type: 'PLA', base: null, support: false, to_bambu: true, source: null, settings: { filament_max_volumetric_speed: '18', hf: { filament_max_volumetric_speed: '30' } }, printers: { [H]: { nozzle_temperature: '225' } } });
});

test('editing does not touch what is saved until it is', () => {
  const saved = { id: 1, vendor: 'A', name: 'B', type: 'PLA', settings: { hf: {} }, printers: { [H]: {} } }, f = newForm(saved);
  setValue(f, H, 'nozzle_temperature', '1');
  assert.deepEqual(saved.printers[H], {});
});

test('one line about the printer screens', () => {
  const on = { state: 'on' }, f = { to_bambu: true, bambu: { [H]: on } };
  assert.equal(onScreens(f, [H], true).text, 'H2C');
  assert.equal(onScreens(f, [H, 'Bambu Lab P3C'], true).text, 'Sending');
  assert.equal(onScreens({ ...f, bambu: { [H]: on, x: { state: 'theirs' } } }, [H, 'x'], true).text, 'All 2 printer types');
  assert.deepEqual(onScreens({ ...f, bambu: { [H]: { state: 'failed' } } }, [H], true), { tone: 'warn', text: '0 of 1 printer types' });
  assert.equal(onScreens(f, [H], false).tone, 'warn');
  assert.equal(onScreens({ ...f, to_bambu: false }, [H], true).text, 'Not sent');
  assert.equal(onScreens(f, [], true).text, 'No Bambu printers');
});

test('search and short names', () => {
  const f = { vendor: 'North Shore', name: 'Matte PLA', type: 'PLA' };
  assert.ok(matches(f, 'shore pla'));
  assert.ok(!matches(f, 'pa'));
  assert.equal(short('Bambu Lab P3C'), 'P3C');
});
