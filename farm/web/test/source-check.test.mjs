// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { brokerAnswers, homeAssistantAnswers } from '../src/lib/sourceCheck.js';

const wait = async () => {};

test('a broker that takes the sign-in after a moment counts as connected', async () => {
  let asked = 0;
  const r = await brokerAnswers({ mqttStatus: async () => ({ connected: ++asked === 3 }) }, { wait });
  assert.deepEqual([r.ok, asked], [true, 3]);
});

test('a broker that never does is said so, with what to check', async () => {
  const r = await brokerAnswers({ mqttStatus: async () => ({ connected: false }) }, { wait });
  assert.equal(r.ok, false);
  assert.match(r.text, /can't connect.*user name and the password/);
});

test('Home Assistant is tried with the token just typed, or the one the farm has', async () => {
  const sent = [];
  const api = { testHomeAssistant: async (b) => (sent.push(b), b.token === 'new' ? { success: true } : { success: false, error: 'Invalid access token' }) };
  assert.equal((await homeAssistantAnswers(api, 'http://ha', 'new')).ok, true);
  assert.match((await homeAssistantAnswers(api, 'http://ha', '')).text, /Invalid access token/);
  assert.deepEqual(sent.map((b) => b.token), ['new', '********']);
});
