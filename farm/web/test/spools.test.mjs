import { test } from 'node:test';
import assert from 'node:assert/strict';
import { added, ago, changes, emptyForm, findSpools, formOf, fromCsv, isEmpty, priceGroups, SPOOL_SORTS, spoolRows, toCsv, usualPrice, weighed, whyNot } from '../src/lib/spools.js';
import { sortRows } from '../src/lib/queueTable.js';

const RAW = [
  { id: 1, brand: 'Bambu', material: 'PLA', subtype: 'Matte', color_name: 'Black', rgba: '1F1F1FFF', label_weight: 1000, weight_used: 280, core_weight: 250, cost_per_kg: 20, storage_location: 'Shelf 2', last_dried_at: '2026-12-01T10:00:00' },
  { id: 2, brand: 'Bambu', material: 'PLA', color_name: 'x', color_name_is_synthesized: true, rgba: 'FFFFFFFF', label_weight: 1000, weight_used: 1000, core_weight: 200, cost_per_kg: 25, note: '=1+1' },
  { id: 3, brand: 'Prusament', material: 'PETG', label_weight: 850, weight_used: 0, archived_at: '2026-01-01T00:00:00' }
];
const rows = spoolRows(RAW);

test('a row holds what is left, its value, and only a color name somebody gave', () => {
  assert.deepEqual([rows[0].name, rows[0].remaining, rows[0].pct, rows[0].value, rows[0].color], ['Bambu PLA Matte', 720, 72, 14.4, '#1F1F1F']);
  assert.deepEqual([rows[1].colorName, isEmpty(rows[1]), isEmpty(rows[0]), isEmpty(rows[0], 720), rows[2].archived], ['', true, false, true, true]);
});

test('spools are found by every word, by number, and sorted', () => {
  assert.deepEqual(findSpools(rows, { q: 'black shelf' }).map((s) => s.id), [1]);
  assert.deepEqual(findSpools(rows, { q: '#3' }).map((s) => s.id), [3]);
  assert.deepEqual(findSpools(rows, { material: 'PLA', brand: 'Bambu' }).length, 2);
  assert.deepEqual(sortRows(rows, [{ by: 'left', down: true }], SPOOL_SORTS).map((s) => s.id), [3, 1, 2]);
  assert.deepEqual(sortRows(rows, [], SPOOL_SORTS, (a, b) => b.id - a.id).map((s) => s.id), [3, 2, 1]);
});

test('on the scale the reel is taken off', () => {
  assert.deepEqual(weighed(rows[0], '900'), { left: 650, light: false, over: false });
  assert.deepEqual(weighed(rows[0], 100), { left: 0, light: true, over: false });
  assert.equal(weighed(rows[0], 1500, 200).over, true);
  assert.equal(weighed(rows[0], ''), null);
});

test('only what changed is sent; several spools keep what was left empty', () => {
  const was = formOf(rows[0]);
  assert.deepEqual(changes({ ...was }, was), {});
  assert.deepEqual(changes({ ...was, left: 500, note: ' dry box ', color: '#ff0000' }, was), { note: 'dry box', rgba: 'FF0000FF', weight_used: 500 });
  assert.deepEqual(changes({ ...was, dried: '' }, was), { last_dried_at: null });
  assert.deepEqual(changes({ ...emptyForm(), storage_location: 'Garage', cost_per_kg: 0 }), { cost_per_kg: 0, storage_location: 'Garage' });
});

test('an emptied price and maker go off the spool', () => {
  const was = formOf(rows[0]);
  assert.deepEqual(changes({ ...was, cost_per_kg: '', brand: '' }, was), { cost_per_kg: null, brand: '' });
  assert.deepEqual(changes({ ...was, cost_per_kg: null }, was), { cost_per_kg: null });
  assert.deepEqual(changes({ ...emptyForm(), cost_per_kg: null }), {});
});

test('when only some spools could be added, it says how many', () => {
  const s = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  assert.deepEqual([added(s(1)[0], 1).text, added(s(3), 3).text, added(s(3), 3).bad], ['Added the spool.', 'Added 3 spools.', false]);
  const few = added({ created: s(8), requested_count: 10, failed_count: 2, failures: ['x', 'y'] }, 10);
  assert.deepEqual([few.spools.length, few.text, few.bad], [8, 'Added 8 of 10 spools. Add the other 2 again.', true]);
});

test('an error is a sentence, also when it comes as an object', () => {
  assert.equal(whyNot('Spool not found in Spoolman'), 'Spool not found in Spoolman');
  assert.equal(whyNot({ message: 'Spoolman rejected the request', upstream_status: 400, upstream_body: '{"message":"Weight must be positive."}' }), 'Spoolman rejected the request: Weight must be positive');
  assert.equal(whyNot({ message: 'Spoolman rejected the request', upstream_body: '<html>' }), 'Spoolman rejected the request');
  assert.equal(whyNot([{ msg: 'too long' }]), 'too long');
  assert.deepEqual([whyNot(null), whyNot({})], ['', '']);
});

test('prices by maker and material, and what a new one most likely costs', () => {
  const g = priceGroups(rows);
  assert.deepEqual(g.map((x) => [x.brand, x.material, x.ids, x.price, x.mixed]), [['Bambu', 'PLA', [1, 2], null, true], ['Prusament', 'PETG', [3], null, false]]);
  assert.deepEqual([usualPrice(rows, 'bambu ', 'pla'), usualPrice(rows, 'Prusament', 'PETG')], [25, null]);
});

test('a file made here reads in again, and a formula stays text', () => {
  const csv = toCsv(rows);
  assert.match(csv, /'=1\+1/);
  const back = fromCsv(csv);
  assert.equal(back.error, null);
  assert.deepEqual(back.rows.map((r) => r.error), ['', '', '']);
  assert.deepEqual(back.rows[0].spool, { material: 'PLA', brand: 'Bambu', subtype: 'Matte', color_name: 'Black', storage_location: 'Shelf 2', rgba: '1F1F1FFF', label_weight: 1000, core_weight: 250, cost_per_kg: 20, weight_used: 280 });
  assert.equal(back.rows[1].spool.note, '=1+1');
  assert.deepEqual(back.rows.map((r) => r.dried), ['2026-12-01T10:00:00', undefined, undefined]);
  const own = fromCsv('material,last_dried_at\nPLA,2026-12-31\nPLA,2026-12-31 08:00\nPLA,last week\n').rows;
  assert.deepEqual(own.map((r) => r.dried), ['2026-12-31T12:00:00', '2026-12-31T08:00', undefined]);
  assert.match(own[2].error, /^last dried "last week" isn't a date/);
});

test("another program's file: its own names for columns, and rows that can't be used say why", () => {
  const r = fromCsv('\uFEFFManufacturer;Material;Colour;Remaining;Note\r\nPrusament;PETG;#ff8800;200;"a; b"\r\nX;;zz;5000;\r\n');
  assert.deepEqual(r.rows[0].spool, { material: 'PETG', brand: 'Prusament', note: 'a; b', rgba: 'FF8800FF', weight_used: 800 });
  assert.equal(r.rows[1].error, 'no material, color "ZZ" isn\'t a code like 1F9D55');
  assert.match(fromCsv('a,b\n1,2').error, /material/);
});

test('the file 3D Filament Profiles exports: its color name and code, what is left and what the spool cost', () => {
  const r = fromCsv('\uFEFFid,brand,material,material_type,color,rgb,location,notes,remaining_grams,spool_empty_spool_weight,spool_purchase_price,spool_purchase_currency\n'
    + '7,Polymaker,PLA,Matte,Army Blue,#3A5A7B,Shelf 1,,640,140,24.99,USD\n8,Bambu Lab,PLA,Silk,Dawn,"#FF0000,#00FF00",,gift,,,,\n9,eSUN,PETG,,Black,,,,2500,,60,USD\n');
  assert.deepEqual(r.rows.map((x) => x.error), ['', '', '']);
  assert.deepEqual(r.rows[0].spool, { material: 'PLA', brand: 'Polymaker', subtype: 'Matte', color_name: 'Army Blue', storage_location: 'Shelf 1', rgba: '3A5A7BFF', core_weight: 140, cost_per_kg: 24.99, weight_used: 360 });
  assert.deepEqual(r.rows[1].spool, { material: 'PLA', brand: 'Bambu Lab', subtype: 'Silk', color_name: 'Dawn', note: 'gift', rgba: 'FF0000FF' });
  assert.deepEqual(r.rows[2].spool, { material: 'PETG', brand: 'eSUN', color_name: 'Black', label_weight: 2500, cost_per_kg: 24, weight_used: 0 });
});

test('days since a date, for a time without a zone too', () => {
  const now = Date.parse('2026-12-28T06:00:00Z');
  assert.deepEqual(['2026-12-28T05:00:00', '2026-12-27T05:00:00Z', '2026-12-10T06:00:00', '2026-03-01', null, 'x'].map((d) => ago(d, now)), ['today', 'yesterday', '18 days ago', '10 months ago', '', '']);
});
