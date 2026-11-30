// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filamentUnits, filamentExternals, globalTrayId, isRackPrinter } from '../src/lib/filamentSlots.js';

// What an H3C (one AMS 3H as unit 32, nine per-hotend inputs 247-255) reported.
const h3c = JSON.parse(readFileSync(new URL('./fixtures/h3c-status.json', import.meta.url), 'utf8'));
const unique = (xs) => new Set(xs).size === xs.length;

test('the H3C is a rack printer', () => {
  assert.equal(isRackPrinter(h3c), true);
});

test('H3C external inputs have unique ids, so the page renders', () => {
  const ext = filamentExternals(h3c);
  assert.ok(unique(ext.map((e) => e.trayId)));
  assert.ok(unique(ext.map((e) => e.code)));
  // Only inputs with a spool: 247, 248, 249 carry TPU.
  assert.deepEqual(ext.map((e) => e.trayId), [249, 248, 247]);
  assert.deepEqual(ext.map((e) => e.code), ['Ext H7', 'Ext H8', 'Ext H9']);
  assert.ok(ext.every((e) => !e.active), 'tray_now 255 means nothing loaded');
});

test('H3C AMS 3H slots use the global ids 28-36', () => {
  const [u] = filamentUnits(h3c);
  assert.equal(u.label, 'AMS 3H');
  assert.deepEqual(u.slots.map((s) => s.trayId), [28, 29, 30, 31, 32, 33, 34, 35, 36]);
  assert.ok(unique(u.slots.map((s) => s.code)));
  assert.equal(u.slots[3].type, 'ABS');
  assert.equal(u.slots[5].empty, true);
});

test('a regular AMS and two external spools keep their old ids', () => {
  const st = {
    tray_now: 2,
    nozzles: [{}, {}],
    ams: [{ id: '0', tray: [{ id: '0', tray_type: 'PLA' }, { id: '1' }, { id: '2', tray_type: 'PETG' }, { id: '3' }] },
          { id: '128', is_ams_ht: true, tray: [{ id: '0', tray_type: 'ABS' }] }],
    vt_tray: [{ id: '254', tray_type: 'TPU' }, { id: '255' }]
  };
  assert.equal(isRackPrinter(st), false);
  const [a, ht] = filamentUnits(st);
  assert.deepEqual(a.slots.map((s) => s.trayId), [0, 1, 2, 3]);
  assert.equal(a.slots[2].active, true);
  assert.equal(ht.label, 'HT-B');
  assert.deepEqual(ht.slots.map((s) => s.trayId), [128]);
  assert.deepEqual(filamentExternals(st).map((e) => [e.code, e.trayId, e.empty]), [['Ext-L', 254, false], ['Ext-R', 255, true]]);
});

test('global tray ids match the engine numbering', () => {
  assert.equal(globalTrayId(1, 2), 6);
  assert.equal(globalTrayId(32, 0, 6), 28);
  assert.equal(globalTrayId(7, 3, 7), 40);
  assert.equal(globalTrayId(6, 1, 5), 25);
  assert.equal(globalTrayId(130, 0), 130);
});
