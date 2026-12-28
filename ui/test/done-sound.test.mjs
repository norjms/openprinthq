import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldPlay } from '../src/lib/doneSound.js';

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('plays once for a print that finished while the page was open', () => {
  const s = store();
  assert.equal(shouldPlay(undefined, 7, s), false);     // the page just opened
  assert.equal(shouldPlay(null, 7, s), false);          // the sound was just turned on
  assert.equal(shouldPlay(7, 7, s), false);
  assert.equal(shouldPlay(7, null, s), false);          // turned off
  assert.equal(shouldPlay(7, 8, s), true);
  assert.equal(shouldPlay(7, 8, s), false);             // another open page
  assert.equal(shouldPlay(0, 9, s), true);              // the first print ever
});
