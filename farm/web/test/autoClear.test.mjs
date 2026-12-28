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

test('an alert that stops nothing was cleared while the print went on, or was up when it stood still', () => {
  const e = { message: 'Nozzle Camera is malfunctioning. If this issue occurs multiple times, contact support.', code: '0C00010000020014', at: '2026-12-26T19:53:31', tries: 0 };
  assert.equal(clearedText({ ...e, result: 'cleared' }, clock), '"Nozzle Camera is malfunctioning" came up at 19:53. OpenPrintHQ cleared it while the print went on.');
  assert.equal(clearedText({ ...e, result: 'left_alone', why: 'The print stands still, and the printer gives no other reason' }, clock),
    '"Nozzle Camera is malfunctioning" was up when the print stopped at 19:53. OpenPrintHQ left it for you. The print stands still, and the printer gives no other reason.');
  const now = Date.parse('2026-12-26T21:00:00Z');
  assert.deepEqual(inThisPrint([{ id: 2, job: 'Lid', at: e.at, result: 'cleared' }, { id: 1, job: 'Lid', at: e.at, result: 'went_on' }], 'Lid', now).map((x) => x.id), [1]);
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
