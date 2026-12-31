// SPDX-License-Identifier: AGPL-3.0-or-later
// A printer's name and connection in its Settings, and finding it again at another address (OPHQ-339).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionChanges, connectionFields, connectionForm, connectionProblem, reachesAnew } from '../src/lib/printerConnection.js';
import { relink, relocate } from '../src/lib/relocate.js';

const bambu = { id: 1, name: 'H2D', connection_type: 'bambu', ip_address: '192.0.2.4', model: 'H2D', serial_number: '0948A' };
const prusa = { id: 2, name: 'MK4S', connection_type: 'prusalink', ip_address: '192.0.2.5', moonraker_port: 80, model: null, serial_number: 'prusalink:1' };

test('only what somebody changed is sent, and the saved code is never shown', () => {
  assert.equal(connectionForm({ ...bambu, access_code: '12345678' }).secret, '');
  assert.equal(connectionChanges(bambu, connectionForm(bambu)), null);
  assert.deepEqual(connectionChanges(bambu, { ...connectionForm(bambu), name: ' Left ', secret: ' 87654321 ' }), { name: 'Left', access_code: '87654321' });
  assert.deepEqual(connectionChanges(prusa, { ...connectionForm(prusa), ip_address: '192.0.2.9', port: '8080', secret: 'k', model: 'MK4S' }),
    { ip_address: '192.0.2.9', model: 'MK4S', moonraker_port: 8080, moonraker_api_key: 'k' });
  assert.deepEqual(connectionChanges(bambu, { ...connectionForm(bambu), model: '' }), { model: null });
});

test('each kind has its own fields', () => {
  assert.deepEqual([connectionFields(bambu).port, connectionFields(bambu).secret.label], [false, 'Access code']);
  assert.deepEqual([connectionFields(prusa).port, connectionFields(prusa).secret.label], [true, 'PrusaLink password']);
  assert.equal(connectionFields({ connection_type: 'flashforge' }).secret, null);
});

test('a form that cannot be saved says why', () => {
  assert.match(connectionProblem(bambu, { ...connectionForm(bambu), name: ' ' }), /name/);
  assert.match(connectionProblem(bambu, { ...connectionForm(bambu), ip_address: '' }), /address/);
  assert.match(connectionProblem(prusa, { ...connectionForm(prusa), port: '99999' }), /port/);
  assert.equal(connectionProblem(prusa, connectionForm(prusa)), '');
  assert.equal(reachesAnew({ name: 'x', model: 'y' }), false);
  assert.equal(reachesAnew({ access_code: 'y' }), true);
  assert.equal(reachesAnew(null), false);
});

const now = async () => {};
const farm = (printers, others, asked = []) => ({
  printers: async () => printers, updatePrinter: async (id, body) => { asked.push([id, body]); }, printerAction: async (id, a) => { asked.push([id, a]); },
  discoverScan: async () => { asked.push('bambu'); }, discoverScanStatus: async () => ({ running: false }), discoveredPrinters: async () => [{ serial: '0948A', ip_address: '192.0.2.40' }],
  discoverKlipperScan: async () => { asked.push('klipper'); }, discoverKlipperScanStatus: async () => ({ running: false }), discoveredKlipperPrinters: async () => [],
  discoverOthersScan: async () => { asked.push('others'); }, discoverOthersScanStatus: async () => ({ running: false }), discoveredOthers: async () => others
});

test('a Prusa printer at another address is looked for with the scan that knows its kind', async () => {
  const asked = [];
  const others = [{ connection_type: 'octoprint', ip_address: '192.0.2.8', port: 80 }, { connection_type: 'prusalink', ip_address: '192.0.2.9', port: 80 }, { connection_type: 'prusalink', ip_address: '192.0.2.10', port: 80 }];
  // .10 belongs to another printer of the farm, .8 is another kind.
  const api = farm([prusa, { ...prusa, id: 3, ip_address: '192.0.2.10' }], others, asked);
  const r = await relocate(prusa, api, now);
  assert.deepEqual(asked, ['others']);
  assert.equal(r.status, 'candidate');
  assert.deepEqual(r.devices.map((d) => d.ip_address), ['192.0.2.9']);
  await relink(prusa, r.devices[0], api);
  assert.deepEqual(asked.at(-1), [2, { ip_address: '192.0.2.9', moonraker_port: 80 }]);
  assert.equal((await relocate(prusa, farm([prusa], []), now)).status, 'offline');
  assert.equal((await relocate(prusa, farm([prusa], [{ connection_type: 'prusalink', ip_address: '192.0.2.5' }]), now)).changed, false);
});

test('a Bambu Lab printer is known by its serial number, and an MKS by nothing a scan sees', async () => {
  const asked = [];
  assert.deepEqual(await relocate(bambu, farm([bambu], [], asked), now), { status: 'found', device: { serial: '0948A', ip_address: '192.0.2.40' }, newIp: '192.0.2.40', changed: true });
  assert.deepEqual(asked, ['bambu']);
  const mks = { id: 5, connection_type: 'mks', ip_address: '192.0.2.6' };
  assert.deepEqual(await relocate(mks, farm([mks], []), now), { status: 'offline', kind: 'unscanned' });
  await relink(mks, { ip_address: '192.0.2.60' }, farm([mks], [], asked));
  assert.deepEqual(asked.at(-1), [5, { ip_address: '192.0.2.60' }]);
});
