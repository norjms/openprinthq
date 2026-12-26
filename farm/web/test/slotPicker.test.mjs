// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAIN, makers, shortTitle, ofMaker, currentOf, firstOf } from '../src/lib/slotPicker.js';

const f = (title, vendor, type, id) => ({ id, title, vendor, type, low: 1, high: 2, own: false });
const LIST = [f('Generic PETG', 'Generic', 'PETG', 'GFG99'), f('Generic PLA', 'Generic', 'PLA', 'GFL99'), f('Bambu PLA Basic', 'Bambu Lab', 'PLA', 'GFA00'), f('Bambu PLA Metal', 'Bambu Lab', 'PLA', 'GFA00'),
  f('Bambu PETG-CF', 'Bambu Lab', 'PETG-CF', 'GFG50'), f('PolyLite PLA', 'Polymaker', 'PLA', 'GFL00'), f('Push Plastic PETG', 'Push Plastic', 'PETG', 'OFAC57mK')];

test('a brand, then its filaments, the brand not said twice', () => {
  assert.deepEqual(makers(LIST), ['Generic', 'Bambu Lab', 'Polymaker', 'Push Plastic']);
  assert.deepEqual(ofMaker(LIST, 'Push Plastic').map(shortTitle), ['PETG']);
  assert.deepEqual(ofMaker(LIST, 'Bambu Lab').map(shortTitle), ['PLA Basic', 'PLA Metal', 'PETG-CF']);
  assert.equal(shortTitle(LIST[5]), 'PolyLite PLA');
});

test('the window opens on what is loaded', () => {
  assert.equal(currentOf(LIST, { tray_info_idx: 'OFAC57mK', tray_type: 'PETG', tray_sub_brands: '' }).title, 'Push Plastic PETG');
  assert.equal(currentOf(LIST, { tray_info_idx: 'GFA00', tray_type: 'PLA', tray_sub_brands: 'PLA Metal' }).title, 'Bambu PLA Metal');
  assert.equal(currentOf(LIST, { tray_info_idx: 'GFA00', tray_type: 'PLA' }).title, 'Bambu PLA Basic');
  assert.equal(currentOf(LIST, { tray_info_idx: 'P1234567', tray_type: 'PLA' }), null);
});

test('another brand keeps the material where it has it', () => {
  assert.equal(firstOf(LIST, 'Push Plastic', 'PLA').title, 'Push Plastic PETG');
  assert.equal(firstOf(LIST, 'Generic', 'PLA').title, 'Generic PLA');
  assert.equal(firstOf(LIST, 'Bambu Lab', 'PETG').title, 'Bambu PETG-CF');
  assert.equal(firstOf(PLAIN, 'Generic', 'ASA').id, 'GFB98');
  assert.equal(firstOf(LIST, 'Nobody', 'PLA'), null);
});
