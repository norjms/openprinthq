// The address of the running print's picture.
// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { printCoverPath } from '../src/lib/printPicture.js';

test("the engine's own path goes through the gateway", () => {
  assert.equal(printCoverPath({ cover_url: '/api/v1/printers/8/cover', subtask_name: 'Gift Box_Plate 1' }),
    '/engine/api/v1/printers/8/cover?job=Gift%20Box_Plate%201');
});

test('another print is another address', () => {
  const at = (subtask_name) => printCoverPath({ cover_url: '/api/v1/printers/8/cover', subtask_name });
  assert.notEqual(at('A'), at('B'));
  assert.equal(at('A'), at('A'));
});

test('no print, no picture', () => {
  assert.equal(printCoverPath({ cover_url: null, subtask_name: 'A' }), null);
  assert.equal(printCoverPath(null), null);
});
