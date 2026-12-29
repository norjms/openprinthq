import test from 'node:test';
import assert from 'node:assert/strict';
import { firmwareAnswer, firmwareSummary } from '../src/lib/firmware.js';

const u = (status, more) => ({ status, update_available: status === 'update_available', current_version: '1.0', ...more });

test('only a comparison says up to date', () => {
  assert.equal(firmwareAnswer(u('up_to_date')).label, 'Up to date');
  for (const s of ['failed', 'no_source', 'off', 'newer_develop_build', 'something new', undefined]) assert.doesNotMatch(firmwareAnswer(u(s)).label, /up to date/i);
});

test('an engine without statuses still tells of updates', () => {
  assert.equal(firmwareAnswer({ update_available: true, latest_version: '2.0' }).label, 'Update to 2.0');
  assert.equal(firmwareAnswer({ update_available: false, current_version: '1.0' }).label, "Couldn't check");
});

test('a reason is shown, and a file only for a Prusa printer', () => {
  assert.equal(firmwareAnswer(u('failed', { reason: "The printer didn't answer." })).note, "The printer didn't answer.");
  assert.equal(firmwareAnswer(u('newer_develop_build', { latest_version: '2.2.0-paxx12-develop-cf0fc0d' })).note, '2.2.0-paxx12-develop-cf0fc0d');
  const more = { latest_version: '9.2.0', download_url: 'https://example.com/a.bbf' };
  assert.equal(firmwareAnswer(u('update_available', { ...more, release_notes: "PrusaLink doesn't take firmware." })).file, more.download_url);
  assert.equal(firmwareAnswer(u('update_available', { ...more, release_notes: 'Fixes' })).file, null);
});

test('the heading', () => {
  assert.equal(firmwareSummary([u('up_to_date'), u('up_to_date')]), 'All up to date');
  assert.equal(firmwareSummary([u('up_to_date'), u('failed')]), "1 couldn't be checked, 1 up to date");
  assert.equal(firmwareSummary([u('update_available'), u('newer_develop_build'), u('no_source')]), '1 update available, 1 newer develop build, 1 without a source');
  assert.equal(firmwareSummary([u('off')]), 'Checks are off');
  assert.equal(firmwareSummary([]), 'No printers to check');
});
