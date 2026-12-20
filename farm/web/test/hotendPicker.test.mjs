// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hotendRequest, hotendOptions, hotendSwatch, hotendPrompt } from '../src/lib/hotendPicker.js';

const src = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

const rack = [
  { addr_id: 0, position: 1, nozzle_type: 'HS01', nozzle_diameter: '0.4', filament_color: '61C680FF', filament_id: 'GFA50' },
  { addr_id: 1, position: 2, nozzle_type: 'HS01', nozzle_diameter: '0.4', filament_color: 'DE4343FF', filament_id: 'GFA01' },
  { addr_id: 4, position: 5, nozzle_type: '', nozzle_diameter: '', filament_color: '00000000', filament_id: '' }
];
// The shape api.js throws: e.detail is the parsed body.
const err409 = (code, hotends = rack) =>
  Object.assign(new Error('x'), { status: 409, detail: { detail: { code, message: 'Pick one', hotends } } });

test('a 409 hotend_needed opens the picker with the rack', () => {
  const r = hotendRequest(err409('hotend_needed'));
  assert.equal(r.code, 'hotend_needed');
  assert.deepEqual(r.hotends.map((h) => h.addr_id), [0, 1, 4]);
});

test('hotend_not_in_rack also opens it, other errors do not', () => {
  assert.ok(hotendRequest(err409('hotend_not_in_rack')));
  assert.equal(hotendRequest(err409('something_else')), null);
  assert.equal(hotendRequest(err409('hotend_needed', [])), null);
  assert.equal(hotendRequest(Object.assign(new Error('x'), { status: 400, detail: { detail: 'Printer not connected' } })), null);
  assert.equal(hotendRequest(new Error('network')), null);
});

test('options carry the position, nozzle, filament and colour', () => {
  const o = hotendOptions(rack);
  assert.deepEqual(o[1], { value: '1', label: 'Hotend 2 · HS01 0.4 mm', sub: 'Rack position 2 · filament GFA01', swatch: '#DE4343' });
  // No nozzle info and a transparent colour: plain label, no swatch.
  assert.deepEqual(o[2], { value: '4', label: 'Hotend 5', sub: 'Rack position 5' });
});

test('swatch reads RGBA and RGB hex', () => {
  assert.equal(hotendSwatch('0178BFFF'), '#0178BF');
  assert.equal(hotendSwatch('#ffffff'), '#FFFFFF');
  assert.equal(hotendSwatch('00000000'), '');
  assert.equal(hotendSwatch('nope'), '');
});

test('prompt names the printer', () => {
  assert.match(hotendPrompt({ code: 'hotend_needed' }, 'P3C'), /^P3C has no hotend on its toolhead/);
  assert.equal(hotendPrompt({ code: 'hotend_not_in_rack', message: 'There is no hotend at rack position 3.' }, 'P3C'),
    'There is no hotend at rack position 3.');
});

test('the control panel sends the picked hotend with Home and uses the shared dropdown', () => {
  const panel = src('lib/components/PrinterControlPanel.svelte');
  assert.match(panel, /import PresetSelect from '\$lib\/components\/PresetSelect.svelte'/);
  assert.match(panel, /hotendRequest\(e\)/);
  assert.match(panel, /Load and home/);
  const api = src('lib/api.js');
  assert.match(api, /homeAxes: \(id, axes, hotend\)/);
  assert.match(api, /&hotend=/);
});
