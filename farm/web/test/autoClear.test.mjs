// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertTitle, clearedText, inThisPrint, sortChoices } from '../src/lib/autoClear.js';

const CAMERA = 'Toolhead Camera initialization failed. This print can still continue, but some AI functions will be disabled.';
const clock = (d) => d.toISOString().slice(11, 16);

test('an alert is named by its first sentence', () => {
  assert.equal(alertTitle(CAMERA), 'Toolhead Camera initialization failed');
  assert.equal(alertTitle('The print plate type is unknown; please replace it with the correct plate.'), 'The print plate type is unknown');
  assert.equal(alertTitle(''), 'An alert');
});

test('what came of a pause, in a sentence or two', () => {
  const e = { message: CAMERA, at: '2026-12-26T19:53:31', tries: 1 };
  const head = '"Toolhead Camera initialization failed" paused the print at 19:53. ';
  assert.equal(clearedText({ ...e, result: 'went_on' }, clock), head + 'OpenPrintHQ cleared it and the print went on.');
  assert.equal(clearedText({ ...e, result: 'gave_up', tries: 3 }, clock), head + 'OpenPrintHQ tried 3 times to clear it and stopped. It waits for you.');
  assert.equal(clearedText({ ...e, result: 'left_alone', why: 'The printer also reports: The front door is open' }, clock),
    head + 'OpenPrintHQ left it for you. The printer also reports: The front door is open.');
});

test('the printer page speaks of this print only', () => {
  const now = Date.parse('2026-12-26T21:00:00Z');
  const list = [{ id: 3, job: 'Lid', at: '2026-12-26T20:00:00' }, { id: 2, job: 'Box', at: '2026-12-26T19:00:00' }, { id: 1, job: 'Lid', at: '2026-12-20T19:00:00' }];
  assert.deepEqual(inThisPrint(list, 'Lid', now).map((e) => e.id), [3]);
  assert.deepEqual(inThisPrint(list, '', now), []);
});

test('what is on, or was seen on this printer, comes first', () => {
  const c = [{ code: 'a', on: false, seen: 0 }, { code: 'b', on: true, seen: 0 }, { code: 'c', on: false, seen: 4 }];
  const { first, more } = sortChoices(c);
  assert.deepEqual([first.map((x) => x.code), more.map((x) => x.code)], [['b', 'c'], ['a']]);
});
