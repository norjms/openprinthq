// SPDX-License-Identifier: AGPL-3.0-or-later
// The H3C's rack, drawn as OrcaSlicer draws it. The fixture is the live H3C on
// hub02 (2026-11-30, idle) with the per-hotend fields the engine now keeps
// (temperature, slot_now, bind_ams, switch count); the expectations are what
// OrcaSlicer's Filament and Hotends tabs showed for the same printer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filamentRack, parseNozzleCode, filamentUnits } from '../src/lib/filamentSlots.js';

const live = JSON.parse(readFileSync(new URL('./fixtures/h3c-rack-status.json', import.meta.url), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(live));

test('nine positions, each with the spool OrcaSlicer shows', () => {
  const r = filamentRack(live);
  assert.equal(r.positions.length, 9);
  const shown = r.positions.map((p) => (p.spool.empty ? 'Empty' : `${p.spool.type}${p.spool.ext ? ' Ext' : ''}`));
  assert.deepEqual(shown, ['PLA-CF', 'PLA', 'PLA', 'ABS', 'PLA', 'Empty', 'PLA', 'TPU Ext', 'TPU Ext']);
  assert.equal(r.positions[7].spool.trayId, 248);
  assert.equal(r.positions[8].spool.trayId, 247);
  assert.equal(r.positions[6].spool.trayId, 34);
});

test('the stale input 249 is not shown on hotend 7', () => {
  const r = filamentRack(live);
  assert.ok(!r.positions.some((p) => p.spool?.trayId === 249));
});

test('feed lines are solid only where the hotend holds filament', () => {
  const r = filamentRack(live);
  assert.deepEqual(r.positions.map((p) => p.feeding), [true, true, true, true, true, false, false, true, true]);
});

test('the dryer wraps positions 6 and 8 on the top row', () => {
  const r = filamentRack(live);
  assert.deepEqual(r.positions.filter((p) => p.inDryer).map((p) => p.pos), [6, 8]);
  assert.deepEqual(r.dryer, { humidity: 14, temp: 16.5, box: { row: 1, from: 6, to: 8 } });
  assert.equal(r.unit.label, 'AMS 3H');
  assert.equal(r.unit.humidity, 19);
});

test('hotends carry their size, flow, temperature and filament color', () => {
  const r = filamentRack(live);
  assert.deepEqual(r.positions.map((p) => p.nozzle.flow), ['Std', 'Std', 'Std', 'Std', 'Std', 'Std', 'Std', 'TPU 2.85', 'Std']);
  assert.equal(r.positions[3].nozzle.currentTemp, 19);
  assert.equal(r.positions[0].nozzle.targetTemp, 0);
  assert.equal(r.positions[7].nozzle.color, '#7CCC6C');
  assert.equal(r.positions[5].nozzle.color, '');
  assert.equal(r.taken, null);
});

test('without slot_now (older engine) the same-number rack slot is used, but not for a TPU 2.85 hotend', () => {
  const st = clone();
  for (const n of st.nozzle_rack) delete n.slot_now;
  const r = filamentRack(st);
  assert.equal(r.positions[7].spool.trayId, 248);
  assert.equal(r.positions[8].spool.trayId, 36);
  assert.equal(r.positions[8].spool.empty, true);
});

test('a hotend on the toolhead keeps its home position', () => {
  const st = clone();
  const n = st.nozzle_rack.find((x) => x.addr_id === 6);
  n.id = 0;
  n.target_temp = 220;
  const r = filamentRack(st);
  assert.equal(r.taken.pos, 7);
  assert.equal(r.positions[6].nozzle.taken, true);
  assert.equal(r.positions[6].nozzle.targetTemp, 220);
});

test('a bound unit with no filament in the hotend falls through to the rack slot', () => {
  const st = clone();
  const n = st.nozzle_rack.find((x) => x.addr_id === 1);
  n.slot_now = 248;
  n.bind_ams = [248];
  n.stat = 0;
  assert.equal(filamentRack(st).positions[1].spool.trayId, 29);
});

test('a printer without rack positions keeps the unit view', () => {
  const st = clone();
  for (const n of st.nozzle_rack) delete n.addr_id;
  assert.equal(filamentRack(st), null);
  assert.equal(filamentRack({ ams: [{ id: 0, tray: [{ id: 0, tray_type: 'PLA' }] }] }), null);
});

test('nozzle codes are read as Bambu Studio reads them', () => {
  assert.deepEqual(
    ['HS01', 'HH01', 'HT01', 'HS00', 'HU05'].map((c) => {
      const p = parseNozzleCode(c);
      return `${p.material}/${p.flow}`;
    }),
    ['Hardened Steel/Std', 'Hardened Steel/HF', 'Hardened Steel/TPU 2.85', 'Stainless Steel/Std', 'Tungsten Carbide/TPU HF']
  );
  assert.equal(parseNozzleCode('hardened_steel'), null);
});

test('the AMS 3H can be dried from the page', () => {
  assert.equal(filamentUnits(live)[0].canDry, true);
  const st = clone();
  st.supports_drying = false;
  assert.equal(filamentUnits(st)[0].canDry, false);
});

test('isDarkColor picks light text only for dark spools', async () => {
  const { isDarkColor } = await import('../src/lib/filamentSlots.js');
  assert.equal(isDarkColor('#000000FF'), true);
  assert.equal(isDarkColor('#161616'), true);
  assert.equal(isDarkColor('#FFFFFFFF'), false);
  assert.equal(isDarkColor('#D9B9A0FF'), false);
  assert.equal(isDarkColor('#E02D2DFF'), false);
  assert.equal(isDarkColor(''), false);
  assert.equal(isDarkColor(null), false);
});

test('the P3C draws its fitted hotends, and its AMS-B has all seven slots beside them', async () => {
  const { filamentExternals } = await import('../src/lib/filamentSlots.js');
  const { loadSlots } = await import('../src/lib/severalPrinters.js').catch(() => ({}));
  const p3c = JSON.parse(readFileSync(new URL('./fixtures/p3c-rack-status.json', import.meta.url), 'utf8'));
  const r = filamentRack(p3c), [u] = filamentUnits(p3c);
  assert.equal(r.positions.length, 5);
  assert.equal(r.unit, null);                      // so the page shows the unit by itself
  assert.deepEqual([u.label, u.humidity, u.slots.length], ['AMS-B', 21, 7]);
  assert.deepEqual([u.slots[0].code, u.slots[0].name, u.slots[6].name, u.slots[0].byHand], ['1', 'AMS-B slot 1', 'AMS-B slot 7', true]);
  assert.ok(filamentExternals(p3c).every((e) => e.byHand));
  if (loadSlots) assert.deepEqual(loadSlots(p3c), []);        // nothing the printer can pull in by itself
  assert.deepEqual(filamentUnits(live)[0].slots.map((s) => s.byHand).includes(true), false);
});
