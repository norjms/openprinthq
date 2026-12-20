// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bambuIgnoresControl, UNSIGNED_CONTROL_NOTE } from '../src/lib/bambuControl.js';

const src = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

test('no warning when the engine signs the commands', () => {
  assert.equal(bambuIgnoresControl({ developer_mode: false, signed_control: true }), false);
});

test('warning when Developer Mode is off and nothing signs', () => {
  assert.equal(bambuIgnoresControl({ developer_mode: false, signed_control: false }), true);
  // An engine that predates signed_control could not sign.
  assert.equal(bambuIgnoresControl({ developer_mode: false }), true);
});

test('no warning in Developer Mode, when unknown, or for other printers', () => {
  assert.equal(bambuIgnoresControl({ developer_mode: true, signed_control: false }), false);
  assert.equal(bambuIgnoresControl({ developer_mode: null }), false);
  assert.equal(bambuIgnoresControl({ developer_mode: false }, false), false);
  assert.equal(bambuIgnoresControl(null), false);
});

test('the note says why and what to do', () => {
  assert.match(UNSIGNED_CONTROL_NOTE, /can't sign commands/);
  assert.match(UNSIGNED_CONTROL_NOTE, /LAN Only Mode and Developer Mode/);
});

test('the control card uses it', () => {
  const panel = src('lib/components/PrinterControlPanel.svelte');
  assert.match(panel, /bambuIgnoresControl\(st, isBambu\)/);
  assert.match(panel, /\{UNSIGNED_CONTROL_NOTE\}/);
  assert.doesNotMatch(panel, /st\.developer_mode === false/);
});
