// A plate is marked clear through the hub when there is one (its alert and its plate check close too), else at the engine.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { answerCheck, clearPlate, forget, plateCheckOf } from '../src/lib/plateChecks.js';

let sent, answer;
beforeEach(() => {
  forget(); sent = [];
  globalThis.fetch = async (url, how = {}) => { sent.push(`${how.method || 'GET'} ${url} ${how.body || ''}`.trim()); const [status, body] = answer(String(url)); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); };
});
const hub = (url) => (/plate-checks$/.test(url) ? [200, { waiting: [{ id: 7, printer: 'H2C' }], reasons: { other: 'Other' } }] : [200, { ok: true }]);

test('with a hub', async () => {
  answer = hub;
  assert.equal((await plateCheckOf('H2C')).check.id, 7);
  assert.equal((await plateCheckOf('U1')).check, null);                 // one question serves them all
  await clearPlate('U1', () => sent.push('engine'));
  await answerCheck(7, {});
  assert.equal(sent.filter((s) => s === 'GET /api/mobile/v1/plate-checks').length, 1);
  assert.ok(sent.some((s) => s.startsWith('POST /api/farm/printers/U1/command') && s.includes('set_ready')));
  assert.ok(sent.at(-1).startsWith('POST /api/plate-checks/7/pass') && sent.at(-1).includes('"set_ready":true'));
});

test('without a hub the engine is asked', async () => {
  answer = (url) => (/plate-checks/.test(url) ? [404, {}] : [200, { success: true }]);
  await clearPlate('U1', () => sent.push('engine'));
  assert.deepEqual(sent, ['GET /api/mobile/v1/plate-checks', 'engine']);
});

test('what the printer did not take is said', async () => {
  answer = () => [200, { state: 'passed', ready_error: 'H2C is offline' }];
  await assert.rejects(answerCheck(7, { reason: 'other' }), /H2C is offline/);
  assert.ok(sent[0].startsWith('POST /api/plate-checks/7/fail'));
});
