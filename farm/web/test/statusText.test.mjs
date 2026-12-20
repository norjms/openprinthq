// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statusText } from '../src/lib/statusText.js';

test('stored statuses are shown in US spelling and other text is left alone', () => {
  assert.equal(statusText('cancelled'), 'canceled');
  assert.equal(statusText('Cancelled'), 'Canceled');
  assert.equal(statusText('cancelling'), 'canceling');
  assert.equal(statusText('Pending'), 'Pending');
  assert.equal(statusText(null), '');
});

test('the Print queue match menu says color', () => {
  const page = readFileSync(new URL('../src/routes/app/queue/+page.svelte', import.meta.url), 'utf8');
  assert.match(page, /'Close color'/);
  assert.doesNotMatch(page, /'(Exact|Close|Any) colour'/);
});
