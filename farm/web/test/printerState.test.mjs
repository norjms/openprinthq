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
  assert.equal(key({ state: 'FAILED', hms_errors: [{}] }), 'error');
  assert.equal(key({ state: 'ERROR' }), 'error');
  assert.equal(displayState(1, { connected: false }).key, 'offline');
});
