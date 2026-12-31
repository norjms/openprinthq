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
  assert.equal(shouldProbe('snapmaker'), true);
  assert.equal(shouldProbe('bambu'), false);
  assert.equal(shouldProbe('klipper', { skip: true }), false);
  assert.equal(shouldProbe(undefined), false);
});

test('a model the farm cannot reach by its own connection says so before anything is typed', async () => {
  const { noLinkYet } = await import('../src/lib/addPrinter.js');
  for (const model of ['Elegoo Centauri', 'Elegoo Centauri Carbon 2', 'Anycubic Kobra 3 Max', 'Anycubic Kobra S1', 'Anycubic Kobra X', 'Anycubic Kobra 2 Pro']) assert.match(noLinkYet({ model }), /can't use the network connection/, model);
  for (const model of ['Elegoo Neptune 4', 'Anycubic Kobra', 'Anycubic Kobra 2 Neo', 'Voron 2.4', 'Bambu Lab X1 Carbon']) assert.equal(noLinkYet({ model }), '', model);
  assert.equal(noLinkYet(null), '');
});

test('why a printer was not added is said, with the way to add it all the same where that helps', async () => {
  const { bambuProblem, keyProblem } = await import('../src/lib/addPrinter.js');
  const of = (d) => bambuProblem({ detail: d });
  assert.match(of({ code: 'printer_says_nothing' }).text, /serial number/);
  assert.equal(of({ code: 'printer_says_nothing' }).anyway, true);
  assert.match(of({ code: 'printer_connection_failed', reason: 'auth_rejected' }).text, /access code/);
  assert.equal(of({ code: 'printer_connection_failed', reason: 'auth_rejected' }).anyway, false);
  assert.equal(of({ code: 'printer_connection_failed' }).anyway, true);
  assert.equal(of('Printer with this serial number already exists'), null);
  assert.equal(bambuProblem(undefined), null);
  assert.match(keyProblem('prusalink', 'x'), /doesn't accept this password.*Settings, Network, PrusaLink/);
  assert.match(keyProblem('octoprint', ''), /asks for an API key/);
});

test('a printer nobody has tried on a real one is marked, and the tried ones are not', async () => {
  const { makersNotTested, notTested, notTestedNote, rowNotTested } = await import('../src/lib/addPrinter.js');
  const rows = [
    { vendor: 'BBL', model: 'Bambu Lab X1 Carbon', mechanism_key: 'bambu_mqtt' }, { vendor: 'Prusa', model: 'Prusa MK4S', mechanism_key: 'prusalink' },
    { vendor: 'Snapmaker', model: 'Snapmaker U1', mechanism_key: 'moonraker' }, { vendor: 'Snapmaker', model: 'Snapmaker J1', mechanism_key: 'octoprint' },
    { vendor: 'Voron', model: 'Voron 2.4 350', mechanism_key: 'moonraker' }, { vendor: 'Creality', model: 'Creality K1', mechanism_key: 'moonraker' },
    { vendor: 'Elegoo', model: 'Elegoo Centauri', mechanism_key: 'moonraker' }];
  assert.deepEqual(rows.filter(rowNotTested).map((r) => r.model), ['Snapmaker J1', 'Voron 2.4 350', 'Creality K1', 'Elegoo Centauri']);
  assert.deepEqual([...makersNotTested(rows)], ['Voron', 'Creality', 'Elegoo']);
  for (const ct of ['octoprint', 'duet', 'flashforge', 'mks', 'snapmaker', 'klipper']) assert.equal(notTested(ct), true, ct);
  assert.equal(notTested('klipper', 'my U1'), false);
  assert.match(notTestedNote('klipper', '', 'Klipper'), /only the Snapmaker U1 has been tried/);
  assert.match(notTestedNote('duet', '', 'Duet / RepRap'), /real Duet \/ RepRap printer/);
  assert.equal(notTestedNote('klipper', 'Snapmaker U1', 'Klipper'), '');
  assert.equal(notTestedNote('bambu', '', 'Bambu Lab'), '');
});
