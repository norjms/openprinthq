import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertMenu } from '../src/lib/alertMenu.js';

const all = { control: true, close: true }, labels = (m) => m.items.map((i) => i.label);
const acts = (log) => ({ clearPlate: (c) => log.push(`clear ${c ? c.id : 'plain'}`), way: (id) => log.push(`way ${id}`), dismiss: () => log.push('dismiss') });
const ready = { id: 5, kind: 'waiting_ready', title: 'H2C: 2 jobs waiting', message: "They can't start: its plate needs clearing.", state: 'open' };

test('a plate that jobs wait for is marked clear from the alert, with its plate check when one waits', () => {
  const log = [], m = alertMenu({ ...ready, context: { kind: 'ready', printer: 'H2C' } }, all, acts(log));
  assert.deepEqual(labels(m), ['Plate is clear', 'Other ways to fix it', 'Dismiss']);
  assert.match(m.lines[1].text, /Take the last print off the plate first/);
  assert.equal(m.items[1].href, '/alerts/5');
  m.items[0].run(); m.items[2].run();
  const c = alertMenu({ ...ready, context: { kind: 'ready', printer: 'H2C', check: { id: 7 } } }, all, acts(log));
  assert.equal(c.items[0].label, 'Print is good, plate is clear'); c.items[0].run();
  assert.deepEqual(log, ['clear plain', 'dismiss', 'clear 7']);
});

test('someone who may not act gets the words and no button that the hub would refuse', () => {
  assert.deepEqual(labels(alertMenu({ ...ready, context: { kind: 'ready' } }, {}, acts([]))), []);
  assert.deepEqual(labels(alertMenu({ id: 6, kind: 'door_open', title: 'Door', message: '', state: 'open', context: { kind: 'guided', paths: [{ id: 'stop', button: 'Stop the print', confirm: 'Stop it?' }] } }, {}, acts([]))), []);
});

test("an alert that can't be cleared from the hub says so and what to do", () => {
  for (const [kind, words] of [['sensor_alert', /can't clear this/], ['door_open', /when the door is shut/], ['spool_missing', /when a spool is set/], ['printer_offline', /switched on/]]) {
    const m = alertMenu({ id: 8, kind, title: 'T', message: 'M', state: 'open', context: {} }, all, acts([]));
    assert.ok(m.lines.some((l) => words.test(l.text)), kind);
  }
});

test('the ways of a guided fix: a question first where the hub has one, the page where it needs an answer', () => {
  const log = [], m = alertMenu({ id: 9, kind: 'print_paused', title: 'Paused', message: '', state: 'open', context: { kind: 'guided', note: 'The door is open.', paths: [
    { id: 'go', button: 'Resume' }, { id: 'stop', button: 'Stop the print', confirm: "It can't be continued." }, { id: 'swap', button: 'Use another spool', fields: [{ name: 'spool' }] }, { id: 'x', button: 'Off', off: 'why' }] } }, all, acts(log));
  assert.deepEqual(labels(m), ['Resume', 'Stop the print', 'Other ways to fix it', 'Dismiss']);
  m.items[0].run(); assert.equal(m.items[1].run, undefined); m.items[1].ask.choices[0].run();
  assert.deepEqual(log, ['way go', 'way stop']);
  assert.equal(m.lines[0].text, 'The door is open.');
});

test('a closed alert offers nothing', () => assert.deepEqual(alertMenu({ ...ready, state: 'fixed', context: {} }, all, acts([])).items, []));
