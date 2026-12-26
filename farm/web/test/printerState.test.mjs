// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// displayState without $lib: the alias is the build's.
const src = readFileSync(new URL('../src/lib/printerState.js', import.meta.url), 'utf8').replace(/^import .*$/m, 'const recentlyOnline = () => false;');
const { displayState } = await import('data:text/javascript,' + encodeURIComponent(src));
const key = (live) => displayState(1, { connected: true, ...live }).key;

test('a failed print asks for the plate, and is not an error for good once that is cleared', () => {
  assert.equal(key({ state: 'FAILED', awaiting_plate_clear: true }), 'clear');
  assert.equal(key({ state: 'FAILED', awaiting_plate_clear: false }), 'ready');
  assert.equal(key({ state: 'FINISH', awaiting_plate_clear: true }), 'clear');
  assert.equal(key({ state: 'FINISH', awaiting_plate_clear: false }), 'ready');
  assert.equal(key({ state: 'FAILED', hms_errors: [{}] }), 'ready');   // a code alone, or one somebody cleared: the alarms decide
  assert.equal(key({ state: 'ERROR' }), 'error');
  assert.equal(displayState(1, { connected: false }).key, 'offline');
});

test('an alarm that explains why a printer does not print makes the label Error until it is cleared', async () => {
  const { statusOf } = await import('../src/lib/printerErrors.js');
  const of = (live, list) => statusOf(displayState(1, { connected: true, ...live }), { connected: true, ...live }, list).key;
  const silent = [{ id: 1, severity: 'serious', title: 'The printer ended the print and did not say why' }];
  assert.equal(of({ state: 'FAILED', hms_errors: [{}] }, silent), 'error');
  assert.equal(of({ state: 'FAILED', hms_errors: [{}] }, []), 'ready');
  assert.equal(of({ state: 'FAILED', awaiting_plate_clear: true }, silent), 'clear');
  assert.equal(of({ state: 'RUNNING' }, silent), 'printing');
  assert.equal(of({ state: 'IDLE' }, [{ severity: 'warning' }]), 'ready');
});
