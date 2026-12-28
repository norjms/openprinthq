// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearAlarms, fromAlarm, errorOf, ordered, printerAlarms, readable } from '../src/lib/printerErrors.js';

test('the hub\'s words are shown, with the code small and only when there is one', () => {
  const a = fromAlarm({ id: 1, printer_id: 5, source: 'bambu', severity: 'serious', title: 'AMS C slot 1 feed resistance is too high', detail: null,
    action: 'Please reduce the feed resistance.', error_code: '0702-2000-0002-0025', message: 'x' });
  assert.equal(a.title, 'AMS C slot 1 feed resistance is too high');
  assert.equal(a.more, 'Please reduce the feed resistance.');
  assert.equal(a.code, '0702-2000-0002-0025');
  assert.equal(fromAlarm({ title: 'Unknown error (code 0C00-0100-0002-0099)', error_code: '0C00-0100-0002-0099' }).code, null);
});

test('an alert is picked by what the engine calls it: its code, or the full one when it stops no print', () => {
  const pick = (a) => { const { clearsItself, clearCode, stopsNothing } = fromAlarm({ source: 'bambu', title: 'A', ...a }); return [clearsItself, clearCode, stopsNothing]; };
  assert.deepEqual(pick({ code: '0C00_0014', clears_itself: false, auto_clear_code: '0C00010000020014' }), [false, '0C00010000020014', true]);
  assert.deepEqual(pick({ code: '0500_8092', clears_itself: true, auto_clear_code: '0500_8092' }), [true, '0500_8092', false]);
  assert.deepEqual(pick({ code: '0500_8092', clears_itself: false }), [false, '0500_8092', false]);      // an engine from before
  assert.deepEqual(pick({ code: '0C00_0014' }), [null, '0C00_0014', false]);
});

test('without the hub, a message that is only a code never stands alone', () => {
  assert.equal(readable('HMS 0500_809C'), false);
  assert.equal(readable('Heater extruder not heating at expected rate'), true);
  assert.equal(fromAlarm({ source: 'bambu', code: '0500_809C', message: 'HMS 0500_809C' }).title, 'Unknown error (code 0500_809C)');
  assert.equal(fromAlarm({ source: 'klipper', code: 'print_error', message: '' }).title, 'The printer reports an error');
  assert.equal(fromAlarm({ source: 'klipper', code: 'print_error', message: 'Move out of range' }).title, 'Move out of range');
});

test('one alarm explains the printer, the same way as in the hub', () => {
  const warn = { severity: 'warning', since: '3' }, bad = { severity: 'serious', since: '1' }, newer = { severity: 'serious', since: '2' }, fatal = { severity: 'fatal', since: '0' };
  assert.deepEqual(ordered([warn, bad, newer]), [newer, bad, warn]);
  assert.equal(errorOf('PAUSE', [warn]), warn);
  assert.equal(errorOf('IDLE', [warn]), null);
  assert.equal(errorOf('FAILED', [bad, warn]), bad);
  assert.equal(errorOf('RUNNING', [bad]), null);
  assert.equal(errorOf('RUNNING', [bad, fatal]), fatal);
  assert.equal(errorOf('PAUSE', undefined), null);
});

test('the hub is asked first, then the engine, and no answer is no alarms', async () => {
  const asked = [], real = globalThis.fetch;
  const answer = (map) => { globalThis.fetch = async (u) => { asked.push(u); return u in map ? { ok: true, json: async () => map[u] } : { ok: false, status: 404 }; }; };
  try {
    answer({ '/api/farm/alarms?state=active': { alarms: [{ id: 1, printer_id: 2, title: 'A', severity: 'warning' }, { id: 2, printer_id: 2, title: 'B', severity: 'serious', first_seen: '1' }] } });
    assert.deepEqual(Object.entries(await printerAlarms('/apps/farm')).map(([k, v]) => [k, v.map((x) => x.title)]), [['2', ['B', 'A']]]);
    answer({ '/apps/farm/api/engine/api/v1/alarms?state=active': [{ id: 9, printer_id: 1, code: '0500_809C', message: 'HMS 0500_809C' }] });
    assert.equal((await printerAlarms('/apps/farm'))[1][0].title, 'Unknown error (code 0500_809C)');
    answer({});
    assert.deepEqual(await printerAlarms(''), {});
  } finally { globalThis.fetch = real; }
});

test('no page decodes codes by itself', () => {
  const page = readFileSync(new URL('../src/routes/app/printers/[id]/+page.svelte', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /hms_errors|hmsDescriptions/);
  assert.match(page, /printerAlarms/);
});

test('clearing takes every shown alert off the list, also when the printer does not take the clear', async () => {
  for (const answers of [true, false]) {
    const calls = [];
    const api = {
      hmsClear: async (id) => { calls.push('clear ' + id); if (!answers) throw new Error('printer offline'); },
      alarmDismiss: async (id) => { calls.push('dismiss ' + id); }
    };
    await clearAlarms(api, 10, [{ id: 380 }, { id: 381 }, { id: undefined }]);
    assert.deepEqual(calls, ['clear 10', 'dismiss 380', 'dismiss 381']);
  }
  const api = { hmsClear: async () => {}, alarmDismiss: async () => { throw new Error('not allowed'); } };
  await assert.rejects(clearAlarms(api, 10, [{ id: 1 }]), /not allowed/);   // the page says so
});
