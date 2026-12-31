// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canRemovePrinters, canChangePrinters, removeQuestion, printerName, removeErrorText, removePrinter, withoutPrinter, REMOVE_EXPLAINER } from '../src/lib/removePrinter.js';

const src = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

test('the question names the printer', () => {
  assert.equal(removeQuestion('H2C'), 'Remove H2C from the farm?');
  assert.equal(removeQuestion('  Voron 2.4 '), 'Remove Voron 2.4 from the farm?');
  assert.equal(removeQuestion(''), 'Remove this printer from the farm?');
  assert.equal(printerName(null), 'this printer');
});

test('the explainer says history is kept and the printer is untouched', () => {
  assert.match(REMOVE_EXPLAINER, /history and stats are kept/);
  assert.match(REMOVE_EXPLAINER, /maintenance log and its smart plug/);
  assert.match(REMOVE_EXPLAINER, /Nothing on the printer itself changes/);
});

test('the owner (or a single-user farm) can remove; a team member cannot', () => {
  assert.equal(canRemovePrinters(null), true);
  assert.equal(canRemovePrinters({}), true);
  assert.equal(canRemovePrinters({ team: true, isOwner: true }), true);
  assert.equal(canRemovePrinters({ team: true, isOwner: false }), false);
  assert.equal(canChangePrinters({ team: true, isOwner: false }), false);
  assert.equal(canChangePrinters({ team: true, isOwner: true }), true);
});

test('removal calls the engine for any brand, by id', async () => {
  for (const id of [1, '7', 42]) {
    const calls = [];
    const api = { deletePrinter: async (x) => { calls.push(x); } };
    assert.equal(await removePrinter(api, id), true);
    assert.deepEqual(calls, [id]);
  }
});

test('a printer that is already gone counts as removed', async () => {
  const api = { deletePrinter: async () => { throw Object.assign(new Error('Printer not found'), { status: 404 }); } };
  assert.equal(await removePrinter(api, 3), true);
});

test('other failures are thrown and said plainly', async () => {
  const api = { deletePrinter: async () => { throw Object.assign(new Error('nope'), { status: 403 }); } };
  await assert.rejects(removePrinter(api, 3), (e) => removeErrorText(e) === 'Only the farm owner can remove printers.');
  assert.match(removeErrorText({ status: 500, message: 'boom' }), /Could not remove the printer: boom/);
  assert.equal(removeErrorText(undefined), 'Could not remove the printer.');
  await assert.rejects(removePrinter({ deletePrinter: async () => {} }, ''));
});

test('the removed printer leaves the list', () => {
  const list = [{ id: 1 }, { id: 2 }, { id: '3' }];
  assert.deepEqual(withoutPrinter(list, '2'), [{ id: 1 }, { id: '3' }]);
  assert.deepEqual(withoutPrinter(list, 3), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(withoutPrinter(null, 1), []);
});

test('api.deletePrinter keeps print history', () => {
  assert.match(src('lib/api.js'), /deletePrinter:[^\n]*\n?[^\n]*delete_archives=false/);
});

test('the Printers list and the printer page both offer Remove', () => {
  const list = src('routes/app/printers/+page.svelte');
  assert.match(list, /RemovePrinterDialog/);
  assert.match(list, /aria-label="Remove \{p\.name\}"/);
  const page = src('routes/app/printers/[id]/+page.svelte');
  assert.match(page, /RemovePrinterDialog/);
  assert.match(page, /Remove printer/);
});

test('the settings popup scrolls, so its remove section is never cut off', () => {
  const m = src('lib/components/PrinterSettingsModal.svelte');
  assert.match(m, /\.mbody \{[^}]*overflow-y: auto/);
  assert.match(m, /max-height: calc\(100vh - 2rem\)/);
});
