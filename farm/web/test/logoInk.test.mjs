// A logo for a dark page gets a dark ground on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lightness } from '../src/lib/logoInk.js';

test('see-through pixels do not count, the others by how much of them is there', () => {
  assert.equal(lightness([255, 255, 255, 0, 0, 0, 0, 255]), 0);
  assert.ok(lightness([255, 255, 255, 255, 0, 0, 0, 0]) > 0.999);
  assert.equal(lightness([0, 0, 0, 0]), null);
  assert.ok(Math.abs(lightness([255, 255, 255, 255, 0, 0, 0, 255]) - 0.5) < 1e-9);
  const blue = lightness([0x5b, 0x73, 0x93, 255, 0x8a, 0xa2, 0xbf, 255]);
  assert.ok(blue > 0.4 && blue < 0.65, 'a mid blue reads on paper as it is');
});
