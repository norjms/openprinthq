// SPDX-License-Identifier: AGPL-3.0-or-later
process.env.TZ = 'America/Chicago';   // before any date is made: the days are the person's own
import test from 'node:test';
import assert from 'node:assert/strict';
const { colorsOf, isCanceled, isDone, isFailed, pickedDays, reasonText, successRate } = await import('../src/lib/history.js');

test('a canceled print counts for neither side of the success rate', () => {
  assert.equal(successRate(118, 25), 83);
  assert.equal(successRate(0, 0), null);
  assert.ok(isCanceled('cancelled') && !isFailed('cancelled'));
  assert.ok(isFailed('failed') && isFailed('aborted') && !isDone('failed'));
  assert.ok(isDone('completed') && !isCanceled('completed'));
});

test('picked days are whole days by their own clock, both included', () => {
  const [from, to] = pickedDays('2026-12-01', '2026-12-31');
  assert.equal(from.toISOString(), '2026-12-01T06:00:00.000Z');
  assert.equal(to.toISOString(), '2027-01-01T06:00:00.000Z');
  // The clocks change on March 8 and November 1: those days are 23 and 25 hours long.
  assert.equal(pickedDays('2026-03-08', '2026-03-08')[1] - pickedDays('2026-03-08', '')[0], 23 * 3600e3);
  assert.equal(pickedDays('2026-11-01', '2026-11-01')[1] - pickedDays('2026-11-01', '')[0], 25 * 3600e3);
});

test('a side left empty: from the first of this month, until the end of today', () => {
  const [from, to] = pickedDays('', '', new Date(2026, 11, 15, 13, 0));
  assert.equal(from.getTime(), new Date(2026, 11, 1).getTime());
  assert.equal(to.getTime(), new Date(2026, 11, 16).getTime());
});

test('reasons are words, also one this page does not know', () => {
  assert.equal(reasonText('userCancelled'), 'Canceled by someone');
  assert.equal(reasonText('noStatusUpdate'), 'The printer never said how it ended');
  assert.equal(reasonText('bedNotLevel'), 'Bed not level');
  assert.equal(reasonText('K1 refused to start the print'), 'K1 refused to start the print');
  assert.equal(reasonText(null), 'No reason given');
});

test('every color of a print', () => {
  assert.deepEqual(colorsOf('#FF0000,#00FF00'), ['#FF0000', '#00FF00']);
  assert.deepEqual(colorsOf('F1F1F1FF, #F1F1F1'), ['#F1F1F1']);
  assert.deepEqual(colorsOf(''), []);
  assert.deepEqual(colorsOf('red;background:url(x)'), []);
});
