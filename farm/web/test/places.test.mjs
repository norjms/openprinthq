import test from 'node:test';
import assert from 'node:assert/strict';
import { isSlot, ownPlaces, parentsFor, placeToStart, slotGroups } from '../src/lib/places.js';

const ROWS = [
  { id: 1, name: 'Box 1', kind: 'drybox', parent_id: 3 }, { id: 2, name: 'Garage', kind: 'other', parent_id: null }, { id: 3, name: 'Rack', kind: 'storage', parent_id: null },
  { id: 4, name: 'Tray', kind: 'storage', parent_id: 1 }, { id: 10, name: 'U1', kind: 'printer', printer_id: 9 },
  { id: 11, name: 'U1 - Toolhead 1', kind: 'external', printer_id: 9, parent_id: 10 }, { id: 20, name: 'Old - External', kind: 'external', printer_id: 4 }
];

test('your own places stand under the place they are in', () => {
  assert.deepEqual(ownPlaces(ROWS).map((p) => [p.name, p.depth, p.inside]), [['Garage', 0, ''], ['Rack', 0, ''], ['Box 1', 1, 'Rack'], ['Tray', 2, 'Box 1']]);
  assert.deepEqual(ownPlaces([{ id: 5, name: 'Lost', kind: 'storage', parent_id: 99 }]).map((p) => p.name), ['Lost']);
  assert.equal(isSlot(ROWS[0]), false);
  assert.deepEqual(ownPlaces(undefined), []);
});
test('a place never goes inside itself', () => {
  assert.deepEqual(parentsFor(ownPlaces(ROWS), 3).map((p) => p.name), ['Garage']);
  assert.equal(parentsFor(ownPlaces(ROWS), null).length, 4);
});
test('a spool that leaves its printer starts on the place it has', () => {
  assert.deepEqual(placeToStart(ROWS, 'garage '), { to: 'Garage', kept: '' });
  assert.deepEqual(placeToStart(ROWS, 'Attic'), { to: 'Attic', kept: 'Attic' }); // typed by hand, not in the list: never lost unseen
  assert.deepEqual(placeToStart(ROWS, ''), { to: null, kept: '' });
  assert.deepEqual(placeToStart(ROWS, 'U1 - Toolhead 1'), { to: null, kept: '' }); // the slot it leaves is no place to keep it
  assert.deepEqual(placeToStart([ROWS[4]], null), { to: '', kept: '' });
});
test('slots by printer, and the ones whose printer is gone last', () => {
  const g = slotGroups(ROWS, [{ id: 9, name: 'Snapmaker U1' }]);
  assert.deepEqual(g.map((x) => [x.name, x.gone, x.slots.length, x.all.length]), [['Snapmaker U1', false, 1, 2], ['Printer 4', true, 1, 1]]);
});
