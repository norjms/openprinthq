// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VENDOR_PORT, vendorForRow, vendorForConnectionType, shouldProbe } from '../src/lib/addPrinter.js';

test('Snapmaker U1 (moonraker in the catalog) is added as Klipper on 7125', () => {
  assert.equal(vendorForRow({ vendor: 'Snapmaker', model: 'Snapmaker U1', mechanism_key: 'moonraker' }), 'klipper');
  assert.equal(VENDOR_PORT.klipper, 7125);
});

test('Snapmaker A-series, Artisan and J1 keep the Snapmaker LAN API', () => {
  for (const model of ['Snapmaker A350', 'Snapmaker Artisan', 'Snapmaker J1']) {
    assert.equal(vendorForRow({ vendor: 'Snapmaker', model, mechanism_key: 'octoprint' }), 'snapmaker');
  }
  assert.equal(vendorForRow({ vendor: 'Snapmaker', model: 'Snapmaker J1' }), 'snapmaker');
});

test('other vendors follow their catalog mechanism', () => {
  assert.equal(vendorForRow({ vendor: 'Prusa', mechanism_key: 'prusalink' }), 'prusa');
  assert.equal(vendorForRow({ vendor: 'Voron', mechanism_key: 'moonraker' }), 'klipper');
  assert.equal(vendorForRow({ vendor: 'BBL', mechanism_key: 'bambu_mqtt' }), 'bambu');
  assert.equal(vendorForRow({ vendor: 'Someone', mechanism_key: 'nope' }), 'octoprint');
});

test('a probe suggestion maps back to the form for that connection type', () => {
  const vendors = [{ key: 'klipper', ct: 'klipper' }, { key: 'prusa', ct: 'prusalink' }];
  assert.equal(vendorForConnectionType(vendors, 'prusalink').key, 'prusa');
  assert.equal(vendorForConnectionType(vendors, 'klipper').key, 'klipper');
  assert.equal(vendorForConnectionType(vendors, 'duet'), null);
});

test('only direct non-Bambu adds are checked first', () => {
  assert.equal(shouldProbe('klipper'), true);
  assert.equal(shouldProbe('snapmaker', { siteConnectorId: '' }), true);
  assert.equal(shouldProbe('bambu'), false);
  assert.equal(shouldProbe('klipper', { siteConnectorId: '3' }), false);
  assert.equal(shouldProbe('klipper', { skip: true }), false);
  assert.equal(shouldProbe(undefined), false);
});
