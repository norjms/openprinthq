// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY, move, toGcode, toProfile, toSteps } from '../src/lib/ejectSteps.js';

test('steps are the lines, without the empty ones', () => {
  assert.deepEqual(toSteps('G28\n\n  EJECT_PART \n'), ['G28', 'EJECT_PART']);
  assert.equal(toGcode(['G28', ' ', 'M84 ']), 'G28\nM84');
});
test('a step moves one place, and not past the ends', () => {
  const s = ['a', 'b', 'c'];
  assert.deepEqual(move(s, 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(move(s, 0, 1), ['b', 'a', 'c']);
  assert.equal(move(s, 0, -1), s); assert.equal(move(s, 2, 1), s);
  assert.deepEqual(s, ['a', 'b', 'c']);
});
test('a profile as the engine takes it, or what is wrong', () => {
  const f = { ...EMPTY, name: ' Sweep ', steps: ['G28'], plates: 'Textured PEI, ', wait_min: 60 };
  const { profile } = toProfile(f);
  assert.equal(profile.name, 'Sweep'); assert.equal(profile.timeout_s, 3600); assert.deepEqual(profile.allowed_plates, ['Textured PEI']); assert.equal(profile.before_url, null);
  assert.match(toProfile({ ...f, name: '' }).error, /name/); assert.match(toProfile({ ...f, steps: [' '] }).error, /step/);
  assert.match(toProfile({ ...f, max_bed_temp_c: '' }).error, /between 0 and 120/);
});
