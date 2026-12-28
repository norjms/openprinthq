// SPDX-License-Identifier: AGPL-3.0-or-later
// The Printers page: a person's own tiles, the scan for every kind, the nozzles' sides and doing one thing on several.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moved, normalizeTiles, shownIn, switched } from '../src/lib/printerTiles.js';
import { countKinds, scanNetwork } from '../src/lib/networkScan.js';
import { nozzleName, withSides } from '../src/lib/nozzles.js';
import { onEach, sameSlot, whyNot } from '../src/lib/severalPrinters.js';

test('tiles nobody changed look as they did', () => {
  const t = normalizeTiles(undefined);
  assert.deepEqual(shownIn(t.buttons), ['resume', 'pause', 'stop', 'queue', 'camera', 'remove']);
  assert.deepEqual(shownIn(t.parts), ['model', 'picture', 'progress']);
  assert.equal(t.across, 2);
});

test('a saved choice is kept, unknown keys go, and a button that is new since keeps its default', () => {
  const t = normalizeTiles({ buttons: { order: ['stop', 'gone', 'pause', 'stop'], hidden: ['pause', 'gone'] }, across: 1 });
  assert.equal(t.buttons.order.filter((k) => k === 'stop').length, 1);
  assert.ok(t.buttons.order.indexOf('stop') < t.buttons.order.indexOf('pause'));
  assert.ok(!t.buttons.order.includes('gone') && t.buttons.order.length === 7);
  assert.ok(!shownIn(t.buttons).includes('pause') && !shownIn(t.buttons).includes('light') && shownIn(t.buttons).includes('queue'));
  assert.equal(t.across, 1);
  assert.deepEqual(normalizeTiles(JSON.parse(JSON.stringify(t))), t);
});

test('moving and switching a button', () => {
  const b = normalizeTiles(null).buttons;
  assert.deepEqual(moved(b, 'pause', -1).order.slice(0, 2), ['pause', 'resume']);
  assert.equal(moved(b, 'resume', -1), b);
  assert.ok(shownIn(switched(b, 'light')).includes('light'));
  assert.ok(!shownIn(switched(b, 'stop')).includes('stop'));
});

const answers = (over = {}) => ({
  discoverScan: async () => {}, discoverScanStatus: async () => ({ running: false, scanned: 254, total: 254 }), discoveredPrinters: async () => [{ name: 'H2D', ip_address: '192.0.2.4', serial: '0948' }],
  discoverKlipperScan: async () => {}, discoverKlipperScanStatus: async () => ({ running: false, scanned: 254, total: 254 }), discoveredKlipperPrinters: async () => [{ name: 'voron', ip_address: '192.0.2.5' }],
  discoverOthersScan: async () => {}, discoverOthersScanStatus: async () => ({ running: false, scanned: 254, total: 254 }),
  discoveredOthers: async () => [{ ip_address: '192.0.2.5', connection_type: 'octoprint', port: 80 }, { ip_address: '192.0.2.6', connection_type: 'prusalink', port: 80 }],
  ...over
});
const now = async () => {};

test('one scan finds every kind, and a Klipper printer that also answers as OctoPrint is listed once', async () => {
  let last;
  const r = await scanNetwork(answers(), '192.0.2.0/24', 'all', (n, of) => (last = [n, of]), now);
  assert.deepEqual(r.found.map((p) => [p.connection_type, p.ip_address]), [['bambu', '192.0.2.4'], ['klipper', '192.0.2.5'], ['prusalink', '192.0.2.6']]);
  assert.equal(countKinds(r.found), '1 Bambu Lab, 1 Klipper, 1 PrusaLink');
  assert.deepEqual(last, [762, 762]);
  assert.deepEqual(r.problems, []);
});

test('an engine without the new scan, or one scan that fails, leaves the others', async () => {
  const no = Object.assign(new Error('Not Found'), { status: 404 });
  const r = await scanNetwork(answers({ discoverOthersScan: async () => { throw no; }, discoverScan: async () => { throw new Error('busy'); } }), 'x', 'all', () => {}, now);
  assert.deepEqual(r.found.map((p) => p.connection_type), ['klipper']);
  assert.equal(r.problems.length, 2);
  assert.match(r.problems[1], /Update the farm/);
  assert.deepEqual((await scanNetwork(answers(), 'x', 'klipper', () => {}, now)).found.length, 1);
});

test('extruder 0 is the right hotend and 1 the left, shown left first', () => {
  assert.deepEqual(withSides([{ id: 0 }, { id: 1 }]).map((n) => [n.id, n.side]), [[1, 'Left'], [0, 'Right']]);
  assert.deepEqual(withSides([{ id: 0 }]).map((n) => n.side), ['']);
  assert.equal(nozzleName({ position: 'left', extruder_index: 1 }, 2), 'Left nozzle');
  assert.equal(nozzleName({ position: 'T2', extruder_index: 2 }, 4), 'Toolhead 3');
});

const tray = (type) => ({ tray_type: type, tray_color: 'FF0000FF' });
const bambu = (id, state = 'IDLE', trays = [tray('PLA'), {}]) => ({ id, name: 'B' + id, vendor: 'bambu', live: { connected: true, state, ams: [{ id: 0, tray: trays }] } });
test('only a printer that is on, idle and able can be picked', () => {
  assert.equal(whyNot(bambu(901), 'load'), '');
  assert.equal(whyNot(bambu(902, 'RUNNING'), 'command'), 'Printing');
  assert.equal(whyNot(bambu(903, 'PAUSE'), 'unload'), 'In a paused print');
  assert.equal(whyNot(bambu(904, 'IDLE', [{}]), 'load'), 'Nothing in its slots');
  assert.equal(whyNot({ id: 905, vendor: 'klipper', live: { connected: true, state: 'ready' } }, 'command'), '');
  assert.match(whyNot({ id: 905, vendor: 'klipper', live: { connected: true, state: 'ready' } }, 'load'), /macro/);
  assert.equal(whyNot({ id: 906, vendor: 'anycubic', controls: { gcode: false }, live: { connected: true, state: 'idle' } }, 'command'), 'Takes no commands');
  assert.equal(whyNot({ id: 907, vendor: 'bambu', live: { connected: false } }, 'load'), 'Offline');
});

test('the same slot on each, and each printer answers for itself', async () => {
  const list = [bambu(1), bambu(2, 'IDLE', [{}, tray('PETG')])];
  assert.deepEqual(sameSlot(list, 'A1'), { 1: 0 });
  const r = await onEach(list, async (p) => { if (p.id === 2) throw new Error('No such macro'); }, 'Sent');
  assert.deepEqual(r, { 1: { ok: true, text: 'Sent' }, 2: { ok: false, text: 'No such macro' } });
});
