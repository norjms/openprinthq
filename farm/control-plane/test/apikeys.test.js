// Scoped API keys: what each scope may reach, and how a key holder is resolved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeFor, allows, presentedKey, keyCaller, normalizeScope, feedMay, withoutSecrets, API_KEY_PREFIX } from '../src/apikeys.js';

test('reads need read, getting work in needs submit, the rest needs control', () => {
  assert.equal(scopeFor('GET', '/api/v1/printers/'), 'read');
  assert.equal(scopeFor('GET', '/api/v1/queue/?status=pending'), 'read');
  assert.equal(scopeFor('POST', '/api/v1/queue/'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/library/files'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/library/files/12/print'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/archives/upload'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/archives/5/reprint'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/printers/3/clear-plate'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/printers/3/clear-plate/'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/printers/3/clear-plate/../print/stop'), 'deny');
  assert.equal(scopeFor('POST', '/api/v1/printers/x/clear-plate'), 'control');
  assert.equal(scopeFor('DELETE', '/api/v1/printers/3/clear-plate'), 'control');
  assert.equal(scopeFor('POST', '/api/v1/printers/3/print/pause'), 'control');
  assert.equal(scopeFor('POST', '/api/v1/projects/4/versions'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/projects/4/versions/'), 'submit');
  assert.equal(scopeFor('POST', '/api/v1/projects/'), 'control');
  assert.equal(scopeFor('PATCH', '/api/v1/projects/4'), 'control');
  assert.equal(scopeFor('POST', '/api/v1/projects/4/add-queue'), 'control');
  assert.equal(scopeFor('GET', '/api/v1/projects/4/versions'), 'read');
  assert.equal(scopeFor('PATCH', '/api/v1/queue/9'), 'control');
  assert.equal(scopeFor('DELETE', '/api/v1/library/files/12'), 'control');
  assert.equal(scopeFor('PUT', '/api/v1/settings/'), 'control');
});

test('account and credential routes never take a key, whatever the method', () => {
  for (const [m, p] of [
    ['GET', '/api/v1/users'], ['POST', '/api/v1/auth/login'], ['GET', '/api/v1/auth/tokens'],
    ['POST', '/api/v1/api-keys/'], ['GET', '/api/v1/mfa/status'], ['PATCH', '/api/v1/groups/1'],
    ['POST', '/api/v1/cloud/login'], ['GET', '/api/v1/settings/backup'], ['POST', '/api/v1/settings/restore'],
    ['GET', '/api/v1/printers/../users'], ['GET', '/api/v1/printers/%2e%2e/users']
  ]) {
    assert.equal(scopeFor(m, p), 'deny', `${m} ${p}`);
    assert.equal(allows('control', scopeFor(m, p)), false);
  }
  // Read-only cloud status is still fine.
  assert.equal(scopeFor('GET', '/api/v1/cloud/status'), 'read');
});

test('a path written another way does not get past the rules', () => {
  for (const p of ['/api/v1/settings/%62ackup', '/api/v1/%75sers', '/api/v1/%61pi-keys', '/api/v1/%73upport/logs', '/api/v1/settings%2Fbackup', '/api/v1/settings/backup#x', '/api/v1/printers\\..\\users',
    '/api/v1//users', '/api/v1/./users', '/api/v1/%2575sers', '/api/v1/settings/back%75p?x=1', '/api/v1/users%00', '/api/v1/settings/%5Fx', '/api/v1/a%zz', '/api/v1/us\ters']) {
    assert.equal(scopeFor('GET', p), 'deny', p);
  }
  // A name with a space, an accent or a bracket is still fine.
  for (const p of ['/api/v1/printers/3/status', '/api/v1/library/files/by-name/Desk%20hook%20%5Bv2%5D.3mf', '/api/v1/tags/caf%C3%A9', '/api/v1/queue/?q=%2e%2e%2f']) assert.equal(scopeFor('GET', p), 'read', p);
});

test('scopes are inclusive', () => {
  assert.ok(allows('control', 'read') && allows('control', 'submit') && allows('control', 'control'));
  assert.ok(allows('submit', 'read') && allows('submit', 'submit') && !allows('submit', 'control'));
  assert.ok(allows('read', 'read') && !allows('read', 'submit'));
  assert.ok(!allows(null, 'read') && !allows('admin', 'read'));
  assert.equal(normalizeScope(' Control '), 'control');
  assert.equal(normalizeScope('owner'), null);
});

test('only ophqk_ keys count, from Bearer or X-API-Key', () => {
  const k = API_KEY_PREFIX + 'abc';
  assert.equal(presentedKey({ headers: { authorization: `Bearer ${k}` } }), k);
  assert.equal(presentedKey({ headers: { 'x-api-key': k } }), k);
  assert.equal(presentedKey({ headers: { authorization: 'Bearer ophqx_extension' } }), '');
  assert.equal(presentedKey({ headers: {} }), '');
});

function reply() {
  const r = { statusCode: 200, body: null };
  r.code = (c) => { r.statusCode = c; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
}

test('a key holder is resolved, and refused past their scope', async () => {
  const k = API_KEY_PREFIX + 'secret';
  const deps = {
    resolveToken: async (t) => (t === k ? { userId: 4, kind: 'api', scope: 'submit', tokenId: 'tid' } : null),
    getUser: async (id) => (id === 4 ? { id: 4, email: 'a@b.example' } : null)
  };
  const req = { headers: { authorization: `Bearer ${k}` } };
  const ok = await keyCaller(req, reply(), 'submit', deps);
  assert.equal(ok.user.id, 4);
  assert.deepEqual(ok.key, { id: 'tid', scope: 'submit' });

  const r1 = reply();
  assert.equal(await keyCaller(req, r1, 'control', deps), null);
  assert.equal(r1.statusCode, 403);
  assert.equal(r1.body.needs, 'control');

  const r2 = reply();
  assert.equal(await keyCaller(req, r2, 'deny', deps), null);
  assert.equal(r2.statusCode, 403);

  const r3 = reply();
  assert.equal(await keyCaller({ headers: { authorization: `Bearer ${API_KEY_PREFIX}nope` } }, r3, 'read', deps), null);
  assert.equal(r3.statusCode, 401);

  // A key of another kind (slicer, extension) is not an API key, even with the right prefix.
  const r4 = reply();
  const other = { ...deps, resolveToken: async () => ({ userId: 4, kind: 'slicer', scope: null }) };
  assert.equal(await keyCaller(req, r4, 'read', other), null);
  assert.equal(r4.statusCode, 401);
});

test('a feed key reaches the status, the loaded spools, the totals and camera stills, and nothing else', async () => {
  const E = '/api/engine/api/v1';
  for (const p of [`${E}/printers/`, `${E}/printers/3/status`, `${E}/printers/3/cover`, `${E}/inventory/assignments`, `${E}/archives/stats`,
    `${E}/spoolman/inventory/slot-assignments/all`, '/api/cameras', '/api/cameras/frame.jpeg?src=p3']) assert.ok(feedMay('GET', p), p);
  for (const [m, p] of [['POST', `${E}/printers/3/print/stop`], ['POST', `${E}/printers/`], ['GET', `${E}/printers/3`], ['GET', `${E}/printers/3/files`], ['GET', `${E}/settings/`],
    ['GET', `${E}/queue/`], ['GET', `${E}/archives/`], ['GET', `${E}/library/files`], ['GET', `${E}/printers/3/status/../files`], ['GET', '/api/me'], ['POST', '/api/cameras'],
    ['GET', '/api/cameras/stream.m3u8?src=p3'], ['HEAD', `${E}/printers/`]]) assert.ok(!feedMay(m, p), `${m} ${p}`);
  const deps = { resolveToken: async () => ({ userId: 4, kind: 'api', scope: 'feed', tokenId: 'tid' }), getUser: async () => ({ id: 4 }) };
  const call = async (method, url, need) => {
    let code = 200; const reply = { code(c) { code = c; return this; }, send() { return this; } };
    await keyCaller({ method, url, headers: { authorization: `Bearer ${API_KEY_PREFIX}x` } }, reply, need, deps); return code;
  };
  assert.equal(await call('GET', `${E}/printers/`, 'read'), 200);
  assert.equal(await call('GET', '/api/me', 'read'), 403);
  assert.equal(await call('POST', `${E}/queue/`, 'submit'), 403);
  assert.equal(await call('GET', `${E}/printers/`, 'deny'), 403);
  assert.equal(allows('feed', 'read'), false);
});

test('a key below control never sees a stored credential', () => {
  const got = withoutSecrets([{ id: 1, name: 'H2C', access_code: '12345678', moonraker_api_key: 'k', has_moonraker_api_key: true, external_camera_url: 'rtsp://me:p@ss@10.0.0.2/a', snap: 'http://cam/snap?user=me&password=pw&size=2', nested: { ha_token: 't', mqtt_password: '', temps: [1, 2] } }]);
  assert.deepEqual(got, [{ id: 1, name: 'H2C', access_code: '', moonraker_api_key: '', has_moonraker_api_key: true, external_camera_url: 'rtsp://10.0.0.2/a', snap: 'http://cam/snap?user=&password=&size=2', nested: { ha_token: '', mqtt_password: '', temps: [1, 2] } }]);
});

test("a camera's address loses a plain password too, and is blank when it can't be told where that ends", () => {
  const got = withoutSecrets({ external_camera_url: 'rtsp://cam:a@b/c#d@192.0.2.2/a', external_camera_snapshot_url: 'http://cam:12/cret@mycam/snap', camera_webrtc_url: '' });
  assert.deepEqual(got, { external_camera_url: 'rtsp://192.0.2.2/a', external_camera_snapshot_url: '', camera_webrtc_url: '' });
});
