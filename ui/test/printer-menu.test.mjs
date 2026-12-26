import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printerMenu } from '../src/lib/printerMenu.js';

const all = (log = []) => Object.fromEntries(['clearPlate', 'passCheck', 'failCheck', 'resume', 'pause', 'cancel', 'clearAlerts', 'hideError', 'reconnect', 'backInService']
  .map((k) => [k, (x) => { log.push(x === undefined ? k : `${k} ${x}`); }]));
const labels = (m) => m.items.map((i) => i.label);
const FEED = { title: 'AMS C slot 1 feed resistance is too high', more: 'Reduce the feed resistance', code: '0702-2000-0002-0025' };

test('a finished print: one step marks the plate clear, and it says what follows', () => {
  const log = [], m = printerMenu({ status: 'clear', job: 'Raizer_BL' }, all(log));
  assert.deepEqual(labels(m), ['Plate is clear']);
  assert.match(m.lines[0].text, /^Raizer_BL is finished\. Take it off the plate first\. A job waiting for this printer can start/);
  m.items[0].run(); assert.deepEqual(log, ['clearPlate']);
  assert.match(printerMenu({ status: 'clear', failed: true }, {}).lines[0].text, /^The last print did not finish\./);
});

test('a plate check that waits is passed or failed in the same place', () => {
  const log = [], m = printerMenu({ status: 'clear', check: 7, reasons: { spaghetti: 'Spaghetti', other: 'Something else' } }, all(log));
  assert.deepEqual(labels(m), ['Print is good, plate is clear', 'Print failed']);
  m.items[0].run(); m.items[1].ask.choices[0].run();
  assert.deepEqual(log, ['passCheck', 'failCheck spaghetti']);
});

test('an error says what it is and what can be done, and a paused print goes on or stops after a question', () => {
  const m = printerMenu({ status: 'error', paused: true, job: 'Lid', progress: 41.6, problems: [FEED] }, all());
  assert.deepEqual(labels(m), ['Resume', 'Cancel print', 'Clear alert', 'Never show this error again on this printer']);
  assert.deepEqual(m.lines, [{ text: 'Lid, 42% done.' }, { title: FEED.title, text: 'Reduce the feed resistance.', code: FEED.code }]);
  const stop = m.items[1]; assert.equal(stop.run, undefined); assert.match(stop.ask.question, /^Stop Lid\?/);
  assert.deepEqual(labels(printerMenu({ status: 'error', needsPlate: true, problems: [FEED, FEED] }, all())), ['Plate is clear', 'Clear alerts', 'Never show this error again on this printer']);
});

test('an error is never an empty menu, and a print that did not start leads to the queue', () => {
  assert.match(printerMenu({ status: 'error' }, all()).lines[0].text, /^It doesn't say which one/);
  const m = printerMenu({ status: 'error', problems: [{ title: 'The printer did not start the print it was sent' }] }, { ...all(), openQueue: () => {} });
  assert.deepEqual(labels(m), ['Open the print queue', 'Clear alert', 'Never show this error again on this printer']);
});

test('offline, out of service, printing and ready', () => {
  assert.deepEqual(labels(printerMenu({ status: 'offline' }, all())), ['Try again']);
  const s = printerMenu({ status: 'service', reason: 'New nozzle' }, all());
  assert.deepEqual([labels(s), s.lines[0].text], [['Back in service'], 'New nozzle. It gets no new jobs.']);
  const p = printerMenu({ status: 'printing', job: 'Gate', progress: 76, left: '59m' }, all());
  assert.deepEqual([labels(p), p.lines[0].text], [['Pause', 'Cancel print'], 'Gate, 76% done, 59m left.']);
  assert.equal(printerMenu({ status: 'ready' }, all()), null);
  assert.deepEqual(labels(printerMenu({ status: 'ready', problems: [FEED] }, all())), ['Clear alert']);
});

test('someone who may only look reads what is wrong and is offered nothing', () => {
  for (const status of ['clear', 'error', 'paused', 'printing', 'offline', 'service']) assert.deepEqual(printerMenu({ status, problems: [FEED], check: 1, reasons: { a: 'A' } }, {}).items, [], status);
});
