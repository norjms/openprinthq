// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_INSTALL_SUBNET, subnet24, defaultSubnet, exampleIp, printerList, printerSubnet, connectorSubnet } from '../src/lib/subnet.js';
import { subnetOf } from '../src/lib/relocate.js';

test('first install (no printers) defaults to 192.168.1.0/24', () => {
  assert.equal(FIRST_INSTALL_SUBNET, '192.168.1.0/24');
  assert.equal(defaultSubnet([]), '192.168.1.0/24');
  assert.equal(defaultSubnet(null), '192.168.1.0/24');
  assert.equal(defaultSubnet(undefined), '192.168.1.0/24');
});

test('with printers, defaults to the printers subnet', () => {
  assert.equal(defaultSubnet([{ ip_address: '10.20.30.44' }, { ip_address: '10.20.30.45' }]), '10.20.30.0/24');
});

test('printers on several subnets: the first printer in the list wins', () => {
  const list = [{ ip_address: '192.168.7.12' }, { ip_address: '192.168.1.20' }, { ip_address: '192.168.1.21' }];
  assert.equal(defaultSubnet(list), '192.168.7.0/24');
});

test('printers without a usable IPv4 are skipped', () => {
  const list = [{ ip_address: '' }, { ip_address: 'voron.local' }, { ip_address: '300.1.1.1' }, { ip_address: '172.16.4.9' }];
  assert.equal(defaultSubnet(list), '172.16.4.0/24');
  assert.equal(defaultSubnet([{ ip_address: 'printer.lan' }]), '192.168.1.0/24');
});

test('accepts the wrapped list shapes the engine may return', () => {
  assert.equal(defaultSubnet({ printers: [{ ip_address: '10.0.5.3' }] }), '10.0.5.0/24');
  assert.equal(defaultSubnet({ items: [{ ip_address: '10.0.6.3' }] }), '10.0.6.0/24');
  assert.deepEqual(printerList({ results: [1] }), [1]);
  assert.deepEqual(printerList('nope'), []);
});

test('subnet24 and exampleIp', () => {
  assert.equal(subnet24(' 192.168.1.73 '), '192.168.1.0/24');
  assert.equal(subnet24('192.168.1'), null);
  assert.equal(exampleIp('192.168.1.0/24'), '192.168.1.50');
  assert.equal(exampleIp('10.20.30.0/24'), '10.20.30.50');
  assert.equal(exampleIp('half-typed'), '192.168.1.50');
});

test('relocate falls back to the first-install subnet, not a documentation range', () => {
  assert.equal(subnetOf('192.168.1.88'), '192.168.1.0/24');
  assert.equal(subnetOf(''), '192.168.1.0/24');
});

test('smart plug hint: the printer subnet, else the farm default', () => {
  const list = [{ id: 1, ip_address: '192.168.1.60' }, { id: 2, ip_address: '10.0.5.9' }, { id: 3, ip_address: 'voron.local' }];
  assert.equal(printerSubnet(list, 2), '10.0.5.0/24');
  assert.equal(printerSubnet(list, '2'), '10.0.5.0/24');
  assert.equal(printerSubnet(list, 3), '192.168.1.0/24');
  assert.equal(printerSubnet([], 9), '192.168.1.0/24');
  assert.equal(exampleIp(printerSubnet(list, 2), 60), '10.0.5.60');
  assert.equal(exampleIp(printerSubnet([], 1), 60), '192.168.1.60');
});

test('connector scan: first printer routed through that connector, else none', () => {
  const list = [{ id: 1, ip_address: '192.168.1.60' }, { id: 2, ip_address: '10.9.8.7' }, { id: 3, ip_address: '10.9.9.1' }];
  const routing = { 1: '', 2: 5, 3: 5 };
  assert.equal(connectorSubnet(list, routing, 5), '10.9.8.0/24');
  assert.equal(connectorSubnet(list, routing, '5'), '10.9.8.0/24');
  assert.equal(connectorSubnet(list, routing, 7), null);
  assert.equal(connectorSubnet([], {}, 5), null);
});
