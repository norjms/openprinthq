// Who sees stored credentials: the rules, and then the real server asked by an owner, a member of the team (with
// every printer, and with one) and a read key. The second part needs an empty Postgres (OPHQ_TEST_DATABASE_URL, as
// CI gives it) and starts the server against a stand-in engine and go2rtc whose every answer holds a made-up code.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { holdsCredentials, keepHidden } from '../src/credentials.js';
import { withoutSecrets } from '../src/apikeys.js';

test('files that hold credentials are known by the path the engine will read', () => {
  for (const p of ['/api/v1/settings/backup', '/api/v1/settings/backup/?x=1', '/api/v1/local-backup/files/a.zip',
    '/api/v1/github-backup/configs', '/api/v1/support/bundle', '/api/v1/settings/%62ackup', '/api/v1/settings%2Fbackup',
    '/api/v1/printers/../settings/backup', '/api/v1/printers/%2e%2e/settings/backup', '/api/v1\\settings\\backup',
    '/api/v1//settings//backup', '/api/v1/settings/backup#x', '/api/v1/%ff']) assert.equal(holdsCredentials(p), true, p);
  for (const p of ['/api/v1/printers/', '/api/v1/settings', '/api/v1/settings/', '/api/v1/printers/1/ams-backup?enabled=true',
    '/api/v1/library/files?q=support%20leg', '/api/v1/projects/4/versions']) assert.equal(holdsCredentials(p), false, p);
});

test('a form that returns a blank keeps the stored value', () => {
  const current = { ha_token: 't0k', obico_ml_url: 'http://me:pw@10.0.0.9:3333', currency: 'USD', mqtt_password: '' };
  assert.deepEqual(keepHidden({ ha_token: '', obico_ml_url: 'http://10.0.0.9:3333', currency: 'EUR', mqtt_password: 'new' }, current),
    { ha_token: 't0k', obico_ml_url: 'http://me:pw@10.0.0.9:3333', currency: 'EUR', mqtt_password: 'new' });
  assert.deepEqual(keepHidden({ ha_token: 'changed' }, current), { ha_token: 'changed' });
  assert.deepEqual(keepHidden({ access_code: '' }, null), { access_code: '' });
  assert.deepEqual(keepHidden([1], current), [1]);
});

test('a credential inside a longer text goes too, and other text stays', () => {
  assert.equal(withoutSecrets('dial rtsps://bblp:12345678@10.0.0.5:322/live: refused'), 'dial rtsps://10.0.0.5:322/live: refused');
  assert.equal(withoutSecrets('{"type":"error","value":"open rtsp://a:b@h/x"}'), '{"type":"error","value":"open rtsp://h/x"}');
  for (const s of ['{"url":"http://a.com","email":"x@y.com"}', 'see https://a.com or me@b.com', 'A&B: 20 @ 5']) assert.equal(withoutSecrets(s), s);
  assert.equal(withoutSecrets(null), null);
});

const DB = process.env.OPHQ_TEST_DATABASE_URL;
const CODE = 'zqcode77';           // the access code no viewer may see, in any form
const GATEWAY = 'made-up-gateway-secret';   // what the proxy adds beside who somebody is
const SRC = fileURLToPath(new URL('../src/server.js', import.meta.url));
const OWNER = 'owner@shop.test', ALL = 'all@shop.test', ONE = 'one@shop.test';

describe('the running server', { skip: DB ? false : 'OPHQ_TEST_DATABASE_URL is not set' }, () => {
  let engine, go2rtc, child, base, readKey, controlKey, memberKey;
  const writes = [];
  const sources = new Map();   // what go2rtc was last told to pull, by stream name
  let log = '';

  const printer = (id) => ({ id, name: `P${id}`, model: 'N7', connection_type: 'bambu', is_active: true, ip_address: `192.0.2.${id}`,
    serial_number: `SN${id}`, access_code: CODE, external_camera_url: `rtsp://cam:${CODE}@192.0.2.9${id}/live`,
    external_camera_snapshot_url: `http://192.0.2.9${id}/snap?user=cam&password=${CODE}` });

  const as = (who) => (who?.startsWith('ophqk_') ? { authorization: `Bearer ${who}` } : { 'x-authentik-email': who, 'x-ophq-gateway': GATEWAY });
  const ask = (who, path, opts = {}) => fetch(base + path, { ...opts,
    headers: { ...as(who), ...(opts.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(20000) });

  before(async () => {
    engine = Fastify();
    engine.get('/api/v1/printers/', async () => [printer(1), printer(2)]);
    engine.get('/api/v1/printers/:id', async (req) => printer(Number(req.params.id)));
    engine.get('/api/v1/printers/:id/status', async (req) => ({ id: Number(req.params.id), connected: true, state: 'IDLE', camera: { url: `rtsps://bblp:${CODE}@192.0.2.1/x` } }));
    engine.get('/api/v1/settings', async () => ({ currency: 'USD', ha_token: CODE, obico_ml_url: `http://me:${CODE}@192.0.2.8:3333` }));
    engine.get('/api/v1/settings/backup', async (req, reply) => reply.type('application/zip').send(Buffer.from(CODE)));
    engine.get('/api/v1/unreadable', async (req, reply) => reply.type('application/json').send(`{"access_code":"${CODE}"`));
    engine.get('/api/v1/library/files/7/gcode', async (req, reply) => reply.type('text/plain').send('G28\nG1 X10\n'));
    for (const url of ['/api/v1/settings', '/api/v1/printers/:id']) {
      engine.patch(url, async (req) => { writes.push(req.body); return { ...printer(1), ...req.body, ha_token: CODE }; });
    }
    engine.setNotFoundHandler(async (req, reply) => reply.code(404).send({ detail: `nothing at ${req.url}`, access_code: CODE }));
    const engineUrl = await engine.listen({ host: '127.0.0.1', port: 0 });

    go2rtc = Fastify();
    await go2rtc.register(websocket);
    go2rtc.get('/api/ws', { websocket: true }, (socket) => {
      socket.send(JSON.stringify({ type: 'error', value: `mse: dial rtsps://bblp:${CODE}@192.0.2.1:322/x: refused` }));
      socket.send(Buffer.from([1, 2, 3]));
    });
    go2rtc.addContentTypeParser('*', { parseAs: 'string' }, (req, body, done) => done(null, body));
    go2rtc.post('/api/webrtc', async (req, reply) => reply.code(500).type('text/plain').send(`dial rtsps://bblp:${CODE}@192.0.2.1:322/x: refused`));
    go2rtc.put('/api/streams', async (req) => { sources.set(req.query.name, req.query.src); return {}; });
    go2rtc.setNotFoundHandler(async (req, reply) => reply.code(500).send(`open rtsps://bblp:${CODE}@192.0.2.1`));
    const go2rtcUrl = await go2rtc.listen({ host: '127.0.0.1', port: 0 });

    const port = 20000 + Math.floor(Math.random() * 20000);
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [SRC], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, PORT: String(port), DATABASE_URL: DB,
      SESSION_SECRET: 'x'.repeat(40), OPHQ_GATEWAY_SECRET: GATEWAY, OPHQ_TEAM_MODE: '1', OPHQ_ENGINE_URL: engineUrl, OPHQ_GO2RTC_URL: go2rtcUrl, OPHQ_PUBLIC_URL: base } });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
    for (let i = 0; ; i++) {
      if (await fetch(base + '/api/me').then(() => true).catch(() => false)) break;
      if (i > 120 || child.exitCode !== null) throw new Error('the server did not start:\n' + log.slice(-3000));
      await new Promise((r) => setTimeout(r, 250));
    }
    const pg = (await import('pg')).default;
    const db = new pg.Client({ connectionString: DB });
    await db.connect();
    const { rows } = await db.query("INSERT INTO users (email, is_owner) VALUES ($1, true) ON CONFLICT (email) DO UPDATE SET is_owner = true RETURNING id", [OWNER]);
    await db.query("INSERT INTO instances (user_id, subdomain, db_name, status) VALUES ($1, 'single', 'x', 'running') ON CONFLICT DO NOTHING", [rows[0].id]);
    await db.end();
    const key = async (who, scope) => (await (await ask(who, '/api/api-keys', { method: 'POST', body: JSON.stringify({ scope }) })).json());
    const secretOf = (r) => Object.values(r).find((v) => typeof v === 'string' && v.startsWith('ophqk_') && v.length > 30);
    controlKey = secretOf(await key(OWNER, 'control'));
    readKey = secretOf(await key(OWNER, 'read'));
    const put = await ask(controlKey, '/api/team/printer-access', { method: 'PUT', body: JSON.stringify({ version: 1, people: { [ALL]: 'all', [ONE]: [1] }, owners: [OWNER],
      rights: { [ALL]: ['watch', 'queue', 'control'], [ONE]: ['watch', 'queue', 'control'] } }) });
    assert.deepEqual([put.status, await put.json()], [200, { rights: true }]);
    for (const who of [ALL, ONE]) assert.equal((await (await ask(who, '/api/me')).json()).hasAccount, true);
    memberKey = secretOf(await key(ALL, 'control'));
    assert.ok(controlKey && readKey && memberKey);
  });

  after(async () => {
    child?.kill('SIGKILL');
    await engine?.close(); await go2rtc?.close();
  });

  const viewers = () => [['every printer', ALL], ['one printer', ONE], ['a read key', readKey], ["a member's own control key", memberKey]];

  test('an owner, and the hub with the owner\'s control key, still see the codes', async () => {
    for (const who of [OWNER, controlKey]) {
      const list = await (await ask(who, '/api/engine/api/v1/printers/')).json();
      assert.deepEqual(list.map((p) => p.access_code), [CODE, CODE]);
      assert.equal((await (await ask(who, '/api/engine/api/v1/printers/2')).json()).access_code, CODE);
    }
    assert.equal(await (await ask(OWNER, '/api/engine/api/v1/settings/backup')).text(), CODE);
  });

  test('a viewer gets the same printers with the codes blank', async () => {
    for (const [name, who] of viewers()) {
      const list = await (await ask(who, '/api/engine/api/v1/printers/')).json();
      assert.deepEqual(list.map((p) => p.id), who === ONE ? [1] : [1, 2], name);
      assert.deepEqual(list[0], { ...printer(1), access_code: '', external_camera_url: 'rtsp://192.0.2.91/live',
        external_camera_snapshot_url: 'http://192.0.2.91/snap?user=&password=' }, name);
      assert.equal((await (await ask(who, '/api/engine/api/v1/printers/1/status')).json()).state, 'IDLE', name);
      assert.equal((await (await ask(who, '/api/engine/api/v1/settings')).json()).currency, 'USD', name);
      const gcode = await ask(who, '/api/engine/api/v1/library/files/7/gcode');
      assert.equal(await gcode.text(), 'G28\nG1 X10\n', name);
    }
  });

  test('no page of the farm gives a viewer a code', async () => {
    const routes = [...readFileSync(SRC, 'utf8').matchAll(/^app\.(?:get|all)\('(\/[^']+)'/gm)].map((m) => m[1])
      .filter((r) => !/^\/api\/(internal|connector)\//.test(r))      // the engine's and the connectors' own, behind their secrets
      .map((r) => r.replace(/:[A-Za-z]+/g, '1').replace('*', 'x'));
    assert.ok(routes.length > 40, `only ${routes.length} routes found`);
    const engineRoutes = ['printers/', 'printers/1', 'printers/1/status', 'settings', 'settings/backup', 'settings/%62ackup', 'settings%2Fbackup',
      'printers/%2e%2e/settings/backup', 'local-backup/files', 'github-backup/configs', 'support/bundle', 'unreadable', 'nowhere'].map((p) => '/api/engine/api/v1/' + p);
    for (const [name, who] of viewers()) {
      for (const r of [...routes, ...engineRoutes]) {
        const res = await ask(who, r);
        const body = JSON.stringify([...res.headers]) + Buffer.from(await res.arrayBuffer()).toString('latin1');
        assert.ok(!body.includes(CODE), `${name}: ${r} answered ${res.status} with the code`);
      }
      assert.equal((await ask(who, '/api/engine/api/v1/settings/backup')).status, 403, name);
    }
    const cameras = (await (await ask(ALL, '/api/cameras')).json()).streams;
    assert.ok(cameras.length >= 2 && cameras.every((c) => c.source), 'the cameras are still listed');
  });

  test('the live streams pass the picture and drop the sign-in from messages', async () => {
    const got = await new Promise((resolve, reject) => {
      const out = [];
      const ws = new WebSocket(base.replace('http', 'ws') + '/api/camera/mse/1', { headers: as(ALL) });
      ws.binaryType = 'arraybuffer';
      ws.onmessage = (e) => { out.push(e.data); if (out.length === 2) { ws.close(); resolve(out); } };
      ws.onerror = (e) => reject(new Error(e.message || 'the stream did not open'));
    });
    assert.equal(got[0], '{"type":"error","value":"mse: dial rtsps://192.0.2.1:322/x: refused"}');
    assert.deepEqual([...new Uint8Array(got[1])], [1, 2, 3]);
    const rtc = await ask(ALL, '/api/camera/webrtc/1', { method: 'POST', body: '{"type":"offer","sdp":"v=0"}' });
    assert.equal(rtc.status, 500);
    assert.equal(await rtc.text(), 'dial rtsps://192.0.2.1:322/x: refused');
  });

  test('only an owner changes a printer or sees the totals token', async () => {
    writes.length = 0;
    const patch = (who, path) => ask(who, path, { method: 'PATCH', body: JSON.stringify({ name: 'Renamed' }) });
    for (const [name, who] of viewers()) {
      for (const p of ['/api/engine/api/v1/printers/1', '/api/engine/api/v1/printers/%31', '/api/engine/api/v1/printers%2F1']) assert.equal((await patch(who, p)).status, 403, `${name}: ${p}`);
      assert.equal((await ask(who, '/api/engine/api/v1/printers/1', { method: 'DELETE' })).status, 403, name);
      assert.equal((await ask(who, '/api/engine/api/v1/printers/', { method: 'POST', body: '{}' })).status, 403, name);
    }
    assert.deepEqual(writes, [], 'nothing reached the engine');
    for (const who of [ALL, ONE]) assert.equal((await ask(who, '/api/integration-token')).status, 403);
    assert.match((await (await ask(OWNER, '/api/integration-token')).json()).token, /^ophq_/);
    for (const who of [OWNER, controlKey]) assert.equal((await patch(who, '/api/engine/api/v1/printers/1')).status, 200);
    assert.deepEqual(writes, [{ name: 'Renamed' }, { name: 'Renamed' }]);
  });

  test('a viewer saving settings neither sees nor blanks a credential', async () => {
    writes.length = 0;
    const res = await ask(ALL, '/api/engine/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ currency: 'EUR', ha_token: '', obico_ml_url: 'http://192.0.2.8:3333' }) });
    assert.equal(res.status, 200);
    assert.ok(!(await res.text()).includes(CODE));
    assert.deepEqual(writes, [{ currency: 'EUR', ha_token: CODE, obico_ml_url: `http://me:${CODE}@192.0.2.8:3333` }]);
  });

  // Last: a change to the cameras has them all checked, and the stand-in has no pictures.
  test('a camera takes its user name and password as they are typed, and nobody gets them back', async () => {
    const hard = `${CODE} a@b/c#d?e:f%40!`;
    const enc = encodeURIComponent(hard);
    const send = (path, method, body) => ask(OWNER, path, { method, body: JSON.stringify(body) });
    const listed = async (id) => (await (await ask(OWNER, '/api/cameras')).json()).streams.find((c) => c.id === id);
    const pulls = async (id, want) => {
      const stream_name = `${(await listed(id)).stream_name}_src`;   // the one that pulls the camera
      for (let i = 0; i < 80 && sources.get(stream_name) !== want; i++) await new Promise((r) => setTimeout(r, 100));
      assert.equal(sources.get(stream_name), want);
    };
    const made = await send('/api/cameras', 'POST', { printer_id: 1, name: 'Chamber', url: 'rtsps://192.0.2.13:322/stream0', username: 'cam@home', password: hard });
    assert.equal(made.status, 201);
    const { id } = await made.json();
    const shown = await listed(id);
    assert.deepEqual([shown.source, shown.has_login, shown.has_password], ['rtsps://192.0.2.13:322/stream0', true, true]);
    await pulls(id, `rtsps://cam%40home:${enc}@192.0.2.13:322/stream0`);

    const change = async (body, want) => { assert.equal((await send(`/api/cameras/${id}`, 'PATCH', body)).status, 200); await pulls(id, want); };
    await change({ name: 'Nozzle' }, `rtsps://cam%40home:${enc}@192.0.2.13:322/stream0`);
    await change({ url: 'rtsps://192.0.2.14:322/stream1' }, `rtsps://cam%40home:${enc}@192.0.2.14:322/stream1`);
    await change({ url: `rtsp://cam:${hard}@192.0.2.15:554/s` }, `rtsp://cam:${enc}@192.0.2.15:554/s`);
    await change({ password: 'p%40' }, 'rtsp://cam:p%2540@192.0.2.15:554/s');
    await change({ url: 'rtsp://cam:p%40ss@192.0.2.15:554/s' }, 'rtsp://cam:p%40ss@192.0.2.15:554/s');
    await change({ username: '', password: '' }, 'rtsp://192.0.2.15:554/s');
    assert.equal((await listed(id)).has_login, false);

    const unclear = await send('/api/cameras', 'POST', { printer_id: 1, name: 'X', url: `rtsp://cam:a@${CODE}/b@mycam/s` });
    assert.equal(unclear.status, 400);
    assert.match((await unclear.json()).error, /their own boxes/);
    assert.equal((await send('/api/cameras/99999', 'PATCH', { password: 'x' })).status, 404);
    assert.equal((await ask(OWNER, `/api/cameras/${id}`, { method: 'DELETE' })).status, 200);
    assert.ok(!log.includes(CODE), 'nothing of it in the log');
  });
});
