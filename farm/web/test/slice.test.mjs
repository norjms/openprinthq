// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flattenPresets, withNozzle, systemPrinterFor, printerProfiles, systemOf, presetsFor, defaultProcess,
  namesPrinter, slotLabel, loadedSlots, defaultSlots, presetForSlot, presetForType, platesFor, defaultPlate, asksPlate
} from '../src/lib/slice.js';

const H2D = 'Bambu Lab H2D 0.4 nozzle';
const MK4S = 'Prusa MK4S 0.4 nozzle';

const cats = {
  orca_cloud: {
    printer: [
      { id: 'u1', source: 'orca_cloud', name: 'H2D - OpenPrintHQ Farm', inherits: H2D },
      { id: 'u2', source: 'orca_cloud', name: 'MK4S - OpenPrintHQ Farm', inherits: MK4S },
      { id: 'u3', source: 'orca_cloud', name: 'H2D tuned', inherits: H2D }
    ],
    process: [{ id: 'up1', source: 'orca_cloud', name: '0.20mm Strong', inherits: '0.20mm Standard @BBL H2D' }],
    filament: []
  },
  cloud: {
    printer: [{ id: 'PMUS1', source: 'cloud', name: 'Sidewinder X4 Plus 0.4 nozzle' }],
    process: [{ id: 'PPUS1', source: 'cloud', name: '0.12mm Fine @BBL X1C - Copy' }],
    filament: [{ id: 'GFSG00', source: 'cloud', name: 'PETG Basic', filament_type: 'PETG', compatible_printers: [H2D] }]
  },
  local: { printer: [], process: [], filament: [] },
  standard: {
    printer: [
      { id: H2D, source: 'standard', name: H2D },
      { id: 'Bambu Lab H2D 0.6 nozzle', source: 'standard', name: 'Bambu Lab H2D 0.6 nozzle' },
      { id: MK4S, source: 'standard', name: MK4S }
    ],
    process: [
      { id: 'a', source: 'standard', name: '0.20mm Standard @BBL H2D', compatible_printers: [H2D] },
      { id: 'b', source: 'standard', name: '0.08mm Extra Fine @BBL H2D', compatible_printers: [H2D] },
      { id: 'c', source: 'standard', name: '0.20mm SPEED @MK4S 0.4', compatible_printers: [MK4S] },
      { id: 'd', source: 'standard', name: '0.20mm Standard @BBL X1C', compatible_printers: ['Bambu Lab X1 Carbon 0.4 nozzle'] }
    ],
    filament: [
      { id: 'f1', source: 'standard', name: 'Bambu PLA Basic @BBL H2D', filament_type: 'PLA', compatible_printers: [H2D] },
      { id: 'f2', source: 'standard', name: 'Generic PETG @BBL H2D', filament_type: 'PETG', compatible_printers: [H2D] },
      { id: 'f3', source: 'standard', name: 'Prusament PLA @PG', filament_type: 'PLA', compatible_printers: [MK4S] }
    ]
  }
};

test('a farm printer offers its own OrcaSlicer printer first, then its other ones, then OrcaSlicer\'s', () => {
  const p = flattenPresets(cats);
  const farm = { id: 1, name: 'H2D', preset: 'H2D - OpenPrintHQ Farm', inherits: H2D };
  const names = printerProfiles(farm, p, H2D).map((x) => x.name);
  assert.deepEqual(names, ['H2D - OpenPrintHQ Farm', 'H2D tuned', H2D]);
  assert.ok(!names.includes('Sidewinder X4 Plus 0.4 nozzle'));
});

test('a person\'s own printer for another nozzle is not offered', () => {
  const p = flattenPresets(cats);
  const farm = { id: 1, name: 'H2D', preset: 'H2D - OpenPrintHQ Farm', inherits: H2D };
  assert.deepEqual(printerProfiles(farm, p, 'Bambu Lab H2D 0.6 nozzle').map((x) => x.name), ['Bambu Lab H2D 0.6 nozzle']);
});

test('the printer\'s nozzle picks the matching OrcaSlicer printer when there is one', () => {
  const p = flattenPresets(cats);
  const farm = { inherits: H2D };
  assert.equal(systemPrinterFor(farm, p, '0.6'), 'Bambu Lab H2D 0.6 nozzle');
  assert.equal(systemPrinterFor(farm, p, '0.8'), H2D);
  assert.equal(withNozzle('Snapmaker U1 (0.4 nozzle)', 0.6), 'Snapmaker U1 (0.6 nozzle)');
});

test('processes are only those for the chosen printer, the person\'s own first', () => {
  const p = flattenPresets(cats);
  const profile = printerProfiles({ preset: 'H2D - OpenPrintHQ Farm' }, p, H2D)[0];
  const sys = systemOf(profile, H2D);
  const names = presetsFor(p.process, sys, profile.name).map((x) => x.name);
  assert.deepEqual(names, ['0.20mm Strong', '0.20mm Standard @BBL H2D', '0.08mm Extra Fine @BBL H2D']);
  assert.deepEqual(presetsFor(p.process, MK4S, 'MK4S - OpenPrintHQ Farm').map((x) => x.name), ['0.20mm SPEED @MK4S 0.4']);
  assert.equal(defaultProcess(presetsFor(p.process, H2D, null), '0.20mm Standard @BBL H2D').name, '0.20mm Standard @BBL H2D');
});

test('slot names follow the printer\'s screen', () => {
  assert.equal(slotLabel(0, 1), 'A2');
  assert.equal(slotLabel(2, 0), 'C1');
  assert.equal(slotLabel(128, 0, true), 'HT-A');
  assert.equal(slotLabel(32, 4), 'Rack 5');
  assert.equal(slotLabel(255, 0), 'External 1');
});

test('each plate filament maps to the loaded slot of the same material and the nearest color', () => {
  const entry = {
    ams: [{ id: 0, is_ams_ht: false, trays: [
      { tray_id: 0, tray_type: 'PLA', tray_color: 'FFFFFFFF', exists: true },
      { tray_id: 1, tray_type: 'PETG', tray_color: '00FF00FF', tray_sub_brands: 'PETG Basic', exists: true, saved_preset: { preset_id: 'GFSG00', preset_source: 'cloud', preset_name: 'PETG Basic' } },
      { tray_id: 2, tray_type: 'PETG', tray_color: 'FFFFFFFF', exists: true },
      { tray_id: 3, tray_type: null, exists: false }
    ] }],
    external: [{ ams_id: 255, tray_id: 0, tray_type: 'PETG', tray_color: '808080FF' }]
  };
  const slots = loadedSlots(entry);
  assert.deepEqual(slots.map((s) => s.label), ['A1', 'A2', 'A3', 'External 1']);
  const map = defaultSlots([
    { slot_id: 1, type: 'PETG', color: '#808080' },
    { slot_id: 2, type: 'PETG', color: '#00FF00' },
    { slot_id: 3, type: 'PETG', color: '#FFFFFF' }
  ], slots);
  assert.deepEqual(map, { 1: '255:0', 2: '0:1', 3: '0:2' });

  const p = flattenPresets(cats);
  const fil = presetsFor(p.filament, H2D, 'H2D - OpenPrintHQ Farm', 'filament');
  assert.equal(presetForSlot(slots[1], fil, p.filament).name, 'PETG Basic');
  assert.equal(presetForSlot(slots[2], fil, p.filament).name, 'Generic PETG @BBL H2D');
  assert.equal(presetForSlot(slots[0], fil, p.filament).name, 'Bambu PLA Basic @BBL H2D');
});

test('a printer that reports no loaded filament still gets a fitting preset per material', () => {
  const p = flattenPresets(cats);
  const fil = presetsFor(p.filament, MK4S, null, 'filament');
  assert.equal(presetForType('PLA', fil).name, 'Prusament PLA @PG');
  assert.deepEqual(defaultSlots([{ slot_id: 1, type: 'PLA', color: '#fff' }], []), { 1: null });
});

test('a Bambu preset that names its printer only in its name is read by nozzle', () => {
  assert.equal(namesPrinter('0.20mm Standard @BBL H2D', H2D), true);
  assert.equal(namesPrinter('0.30mm Standard @BBL H2D 0.6 nozzle', H2D), false);
  assert.equal(namesPrinter('0.30mm Standard @BBL H2D 0.6 nozzle', 'Bambu Lab H2D 0.6 nozzle'), true);
  assert.equal(namesPrinter('0.20mm Standard @BBL H2D', 'Bambu Lab H2D 0.6 nozzle'), false);
  assert.equal(namesPrinter('Bambu PLA Basic @BBL H2D', 'Bambu Lab H2D 0.6 nozzle', true), true);
  assert.equal(namesPrinter('0.20mm Standard @BBL X1C', 'Bambu Lab X1 Carbon 0.4 nozzle'), true);
  assert.equal(namesPrinter('0.20mm Standard @BBL H2DP', H2D), false);
  assert.equal(namesPrinter('Silk+ Candy Red', H2D), false);
});

test('a plain model is sliced in PLA, with a preset made for the printer', () => {
  const p = (name, filament_type) => ({ id: name, source: 'standard', name, filament_type });
  assert.equal(presetForType('', [p('Generic ABS @Prusa MK4S', 'ABS'), p('Bambu PLA Basic @System', 'PLA'), p('Generic PLA @Prusa MK4S', 'PLA')]).name, 'Generic PLA @Prusa MK4S');
  assert.equal(presetForType('PLA', [p('Bambu PLA Basic @System', 'PLA')]).name, 'Bambu PLA Basic @System');
  // a Voron has only odd makers' own: a generic one is safer
  assert.equal(presetForType('PLA', [p('FilAr PLA Lirio', 'PLA'), p('Generic PLA @System', 'PLA')]).name, 'Generic PLA @System');
});

test('the plate: the one on the printer, else the project\'s own, else one that takes every filament', () => {
  assert.equal(defaultPlate({ installed_plate: 'Supertack Plate' }, true), 'Supertack Plate');
  assert.equal(defaultPlate({ installed_plate: null }, true), '');
  assert.equal(defaultPlate({}, false), 'Textured PEI Plate');
  assert.equal(platesFor(true)[0][0], '');
  assert.ok(platesFor(false).every(([k]) => k));
  assert.equal(asksPlate('Bambu Lab H2D 0.4 nozzle'), true);
  assert.equal(asksPlate('Prusa MK4S 0.4 nozzle'), false);
});
