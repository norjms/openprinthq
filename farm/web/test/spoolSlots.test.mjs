// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spoolSlotLabel, spoolSlotOptions, toolheadCount, externalInputId, externalSlotIndex } from '../src/lib/spoolSlots.js';

// The printers on hub02 as the engine lists them.
const h2d = { id: 1, model: 'H2D', connection_type: 'bambu', nozzle_count: 2 };
const h3c = { id: 8, model: 'N10', connection_type: 'bambu', nozzle_count: 1 };
const p3c = { id: 7, model: 'N11', connection_type: 'bambu', nozzle_count: 1 };
const x1 = { id: 4, model: 'X1C', connection_type: 'bambu', nozzle_count: 1 };
const mk4s = { id: 3, model: null, connection_type: 'prusalink', nozzle_count: 1 };
const u1 = { id: 9, model: 'Snapmaker U1', connection_type: 'klipper', nozzle_count: 1 };

test('AMS slots keep their letters', () => {
  assert.equal(spoolSlotLabel(h2d, 0, 0), 'AMS A1');
  assert.equal(spoolSlotLabel(h2d, 2, 3), 'AMS C4');
  assert.equal(spoolSlotLabel(h2d, 128, 0), 'AMS HT 1');
});

test('the H3C AMS 3H is not "AMS a5"', () => {
  assert.equal(spoolSlotLabel(h3c, 32, 4), 'AMS 3H slot 5');
});

test("the P3C's seven slots and holders have their names", () => {
  assert.equal(spoolSlotLabel(p3c, 33, 1), 'AMS-B slot 2');
  assert.equal(spoolSlotLabel(p3c, 255, 1), 'Ext H1');
  const o = spoolSlotOptions(p3c);
  assert.deepEqual(o.filter((x) => x.v.startsWith('33:')).map((x) => x.l), [1, 2, 3, 4, 5, 6, 7].map((n) => `AMS-B slot ${n}`));
  assert.deepEqual(o.filter((x) => x.v.startsWith('255:')).map((x) => x.l), [1, 2, 3, 4, 5, 6, 7].map((n) => `Ext H${n}`));
  assert.equal(o.length, 14);
});

test('the H3C external inputs are named for their hotend, as on the printer page', () => {
  // The TPU 2.85 mm on input 248 is stored as slot index 3.
  assert.equal(spoolSlotLabel(h3c, 255, 3), 'Ext H8');
  assert.equal(spoolSlotLabel(h3c, 255, 1), 'Ext H1');
  assert.equal(spoolSlotLabel(h3c, 255, 0), 'Ext H2');
  assert.equal(spoolSlotLabel(h3c, 255, 2), 'Ext H9');
});

test('a dual-nozzle printer has Ext-L and Ext-R, a single one an external spool', () => {
  assert.equal(spoolSlotLabel(h2d, 255, 0), 'Ext-L');
  assert.equal(spoolSlotLabel(h2d, 255, 1), 'Ext-R');
  assert.equal(spoolSlotLabel(x1, 255, 0), 'external spool');
});

test('the U1 has four toolheads, other Klipper and Prusa printers one extruder', () => {
  assert.equal(toolheadCount(u1), 4);
  assert.equal(spoolSlotLabel(u1, 255, 2), 'toolhead 3');
  assert.equal(spoolSlotLabel(mk4s, 255, 0), 'extruder');
  assert.deepEqual(spoolSlotOptions(u1).map((o) => o.v), ['255:0', '255:1', '255:2', '255:3']);
  assert.deepEqual(spoolSlotOptions(mk4s), [{ v: '255:0', l: 'Extruder' }]);
});

test('external slot index and input id are inverses', () => {
  for (const vt of [247, 248, 249, 250, 251, 252, 253, 254, 255]) assert.equal(externalInputId(externalSlotIndex(vt)), vt);
});

test('assign options cover each printer kind with unique values', () => {
  for (const p of [h2d, h3c, p3c, x1, mk4s, u1]) {
    const vs = spoolSlotOptions(p).map((o) => o.v);
    assert.equal(new Set(vs).size, vs.length);
  }
  const h3cOpts = spoolSlotOptions(h3c);
  assert.ok(h3cOpts.some((o) => o.v === '32:4' && o.l === 'AMS 3H slot 5'));
  assert.ok(h3cOpts.some((o) => o.v === '255:3' && o.l === 'Ext H8'));
  const h2dOpts = spoolSlotOptions(h2d);
  assert.ok(h2dOpts.some((o) => o.v === '128:0'));
  assert.ok(h2dOpts.some((o) => o.v === '255:1' && o.l === 'Ext-R'));
});
