// A recent sign-in before a key is made (signin.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handsOut, typedLately } from '../src/signin.js';
import { engineReads } from '../src/team.js';

test('what hands out access', () => {
  for (const r of ['/api/api-keys', '/api/access-keys', '/api/slicer/addon-key', '/api/slicer/printhost-key', '/api/integration-token/regenerate']) {
    assert.ok(handsOut('POST', r), r);
    assert.equal(handsOut('GET', r), null, r);
  }
  const engine = (m, p) => handsOut(m, '/api/engine/*', engineReads(p));
  assert.ok(engine('POST', '/api/v1/api-keys/'));
  assert.ok(engine('PATCH', '/api/v1/users/3'));
  assert.ok(engine('POST', '/api/v1/%61pi-keys/'), 'read as the engine reads it');
  assert.equal(engine('GET', '/api/v1/api-keys/'), null);
  assert.equal(engine('POST', '/api/v1/queue/'), null, 'work is not access');
  assert.equal(engine('DELETE', '/api/v1/api-keys/3'), null, 'taking a key away needs no password');
});

test('ten minutes from when the password was typed', () => {
  const now = 1_900_000_000_000;
  const at = (since) => typedLately({ 'x-ophq-signin-since': since }, now);
  assert.equal(at(String(now / 1000 - 600)), true);
  assert.equal(at(String(now / 1000 - 601)), false);
  assert.equal(at('0'), false);
  assert.equal(at('soon'), false);
  // A proxy that does not say, and the installer.
  assert.equal(at(''), true);
  assert.equal(typedLately({}, now), true);
});

test('every way to make a key in the server is on the list', () => {
  const src = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const made = [...src.matchAll(/app\.post\('([^']+)'[^\n]*\n([\s\S]*?)\n\}\);/g)]
    .filter(([, , body]) => /createPrintHostToken\(|replaceLabelledKey\(|setIntegrationToken\(/.test(body)).map(([, r]) => r);
  assert.ok(made.length >= 5, String(made));
  assert.deepEqual(made.filter((r) => !handsOut('POST', r)), []);
});
