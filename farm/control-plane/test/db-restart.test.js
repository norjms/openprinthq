// OpenPrintHQ control-plane — a database restart must not end the process
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pool, adminPool } from '../src/db.js';

test('an idle connection that PostgreSQL closes is logged, not thrown', () => {
  const said = [];
  const warn = console.warn;
  console.warn = (m) => said.push(m);
  try {
    for (const p of [pool, adminPool]) {
      // emit() throws when nobody listens, which is what ended the process
      assert.doesNotThrow(() => p.emit('error', new Error('terminating connection due to administrator command')));
    }
  } finally {
    console.warn = warn;
  }
  assert.equal(said.length, 2);
});
