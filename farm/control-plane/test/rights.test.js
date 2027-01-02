// What each person may do on the farm (rights.js): the rules, and then the real server asked by an owner, a viewer,
// someone who only sends jobs, someone who runs the printers, someone who looks after spools, and people whose rights
// never arrived. The second part needs a Postgres (OPHQ_TEST_DATABASE_URL, as CI gives it) and starts the server
// against a stand-in engine that writes down every change that reaches it.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { NO_PRINTERS, RIGHTS, parseRights, rightsFor, noPrinters, whyNot, engineNeeds, farmNeeds, covers, mayMakeKey } from '../src/rights.js';
import { engineReads, parseAccessMap } from '../src/team.js';

const GATEWAY = 'made-up-gateway-secret';   // what the proxy adds beside who somebody is
const SRC = fileURLToPath(new URL('../src/server.js', import.meta.url));

test('rights come with the list; without them people watch, and strangers do nothing', () => {
  const body = { version: 1, people: { 'Vi@x.test': 'all', 'q@x.test': [2], 'none@x.test': 'all' }, owners: ['boss@x.test'],
    rights: { 'VI@x.test': ['watch'], 'q@x.test': ['queue', 'watch', 'fly'], 'none@x.test': [] } };
  const map = parseAccessMap(body).map;
  assert.deepEqual(rightsFor(map, 'vi@x.test', false), ['watch']);
  assert.deepEqual(rightsFor(map, 'Q@x.test', false), ['watch', 'queue'], 'a right this farm does not know is left out');
  assert.deepEqual(rightsFor(map, 'none@x.test', false), []);
  assert.deepEqual(rightsFor(map, 'boss@x.test', false), RIGHTS);
  assert.deepEqual(rightsFor(map, 'anyone@x.test', true), RIGHTS);
  assert.deepEqual(rightsFor(map, 'stranger@x.test', false), []);
  // An older hub sends no rights: everyone in its list watches, whatever they could do before.
  const old = parseAccessMap({ version: 1, people: { 'a@x.test': 'all' }, owners: ['boss@x.test'] }).map;
  assert.ok(!('rights' in old));
  assert.deepEqual(rightsFor(old, 'a@x.test', false), ['watch']);
  assert.deepEqual(rightsFor(old, 'boss@x.test', false), RIGHTS);
  assert.deepEqual(rightsFor(null, 'a@x.test', false), []);
  // Someone in the list with no entry in the rights watches too.
  assert.deepEqual(rightsFor(parseAccessMap({ ...body, rights: {} }).map, 'vi@x.test', false), ['watch']);
  assert.match(parseAccessMap({ ...body, rights: [] }).error, /rights/);
  assert.match(parseRights({ 'a@x.test': 'all' }).error, /list/);
  assert.deepEqual(rightsFor({ people: {} }, '__proto__', false), []);
});

test('someone with no printers watches, whatever they were given', () => {
  const map = parseAccessMap({ version: 1, people: { 'new@x.test': [], 'one@x.test': [2], 'boss@x.test': [] }, owners: ['boss@x.test'],
    rights: { 'new@x.test': RIGHTS, 'one@x.test': RIGHTS } }).map;
  assert.deepEqual(rightsFor(map, 'new@x.test', false), ['watch', 'inventory']);
  assert.deepEqual(rightsFor(map, 'one@x.test', false), RIGHTS);
  assert.deepEqual(rightsFor(map, 'boss@x.test', false), RIGHTS);
  assert.deepEqual(['New@x.test', 'one@x.test', 'boss@x.test', 'stranger@x.test'].map((e) => noPrinters(map, e, false)), [true, false, false, false]);
  assert.equal(noPrinters(map, 'new@x.test', true), false);
  assert.equal(whyNot(['queue'], true), NO_PRINTERS);
  assert.match(whyNot(['queue']), /Queue/);
  assert.equal(whyNot('owner', true), 'only an owner changes this');
});

const need = (method, path) => { const n = engineNeeds(method, engineReads('/api/v1' + path)); return Array.isArray(n) ? n.join('|') : n; };

test('what each engine request needs', () => {
  const is = (want, list) => { for (const [m, p] of list) assert.equal(need(m, p), want, `${m} ${p}`); };
  is('watch', [['GET', '/printers/1/status'], ['GET', '/queue/'], ['HEAD', '/library/files/7/download'], ['POST', '/printers/1/camera/webrtc'],
    ['POST', '/printers/1/refresh-status'], ['POST', '/queue/preflight']]);
  is('queue', [['POST', '/queue/'], ['PATCH', '/queue/4'], ['DELETE', '/queue/4'], ['POST', '/queue/4/start'], ['POST', '/queue/4/cancel'],
    ['POST', '/queue/reorder'], ['POST', '/queue/batches/2/dispatch'], ['POST', '/library/files'], ['POST', '/library/files/add-to-queue'],
    ['POST', '/library/files/7/slice'], ['PUT', '/library/files/7'], ['DELETE', '/library/uploads/abc'], ['POST', '/archives/3/reprint'], ['POST', '/projects/'],
    ['PATCH', '/projects/4'], ['POST', '/projects/4/versions'], ['DELETE', '/projects/4/bom/2'], ['POST', '/filament-matching/queue/4/mapping']]);
  is('control', [['POST', '/printers/1/print/pause'], ['POST', '/printers/1/print/stop'], ['POST', '/printers/1/temperature/bed?target=60'], ['POST', '/printers/1/gcode'],
    ['POST', '/printers/1/clear-plate'], ['POST', '/printers/1/connect'], ['PUT', '/printers/1/out-of-service'], ['POST', '/printers/1/slots/0/1/configure'],
    ['POST', '/queue/4/stop'], ['POST', '/queue/4/mark'], ['POST', '/queue/printer/1/resume'], ['POST', '/queue/history/clear'], ['DELETE', '/library/files/7'],
    ['POST', '/library/bulk-delete'], ['POST', '/library/folders/external'], ['DELETE', '/library/trash'], ['DELETE', '/archives/3'], ['DELETE', '/projects/4'], ['PATCH', '/settings'], ['PUT', '/settings/'],
    ['POST', '/smart-plugs/2/control'], ['POST', '/maintenance/items/3/perform'], ['POST', '/alarms/3/ack'], ['POST', '/notifications/'], ['POST', '/something/new']]);
  is('control|inventory', [['POST', '/inventory/spools'], ['PATCH', '/spoolman/inventory/spools/4'], ['POST', '/spoolman/inventory/slot-assignments'], ['DELETE', '/inventory/locations/2']]);
  is('owner', [['POST', '/auth/setup'], ['POST', '/api-keys/'], ['PATCH', '/users/2'], ['POST', '/groups'], ['POST', '/cloud/login'], ['POST', '/orca-cloud/device/start'], ['POST', '/local-backup/run'], ['POST', '/updates/apply'], ['PUT', '/chat-agent/config'], ['POST', '/chat-agent/link-codes'], ['DELETE', '/chat-agent/links/3']]);
  // Written another way, it is still the same request.
  for (const p of ['/printers/%31/print/pause', '/queue/../printers/1/print/pause', '//printers/1/print/pause', '/printers%2F1/print/pause', '/library/%2e%2e/printers/1/print/pause']) assert.equal(need('POST', p), 'control', p);
  assert.equal(need('post', '/printers/1/print/pause'), 'control');
});

test('every farm route that changes something is on this list', () => {
  const src = readFileSync(SRC, 'utf8');
  const got = {};
  for (const [, m, route] of src.matchAll(/^app\.(post|put|patch|delete|all)\('(\/[^']+)'/gm)) {
    const n = farmNeeds(m === 'all' ? 'POST' : m, route);
    (got[Array.isArray(n) ? n.join('|') : n] ||= []).push(`${m} ${route}`);
  }
  assert.deepEqual(got.watch.sort(), ['delete /api/api-keys/:id', 'post /api/api-keys', 'post /api/camera/webrtc/:printerId']);
  assert.deepEqual(got.queue.sort(), ['all /api/library/*', 'post /api/batch', 'post /api/batch/:id/advance', 'post /api/batch/:id/cancel', 'post /api/pub/v1/ingest/metadata',
    'post /api/pub/v1/storage/presign', 'post /api/pub/v1/storage/rescan', 'post /api/slicer/addon-key', 'post /api/slicer/desktop-connect', 'post /api/slicer/desktop-open',
    'post /api/slicer/printhost-key', 'post /api/storage/copy', 'post /api/storage/presign', 'post /api/storage/rescan', 'post /printhost/api/files/local',
    'post /printhost/p/:pid/api/files/local', 'post /printhost/p/:pid/server/files/upload', 'post /printhost/server/files/upload',
    'put /printhost/api/v1/files/:storage/*', 'put /printhost/p/:pid/api/v1/files/:storage/*']);
  assert.ok(got.control.length > 25 && !got['control|inventory']);
  assert.deepEqual([farmNeeds('POST', '/printhost/tags/link'), farmNeeds('PUT', '/printhost/genfilament/filaments/:id'), farmNeeds('GET', '/printhost/tags/spools'), farmNeeds('POST', '/api/anything/new')],
    [['control', 'inventory'], ['control', 'inventory'], ['watch'], ['control']]);
  assert.deepEqual([['POST', '/api/library/models'], ['PUT', '/api/library/models/3'], ['DELETE', '/api/library/models/3'], ['POST', '/api/library/models/bulk-delete']].map(([m, p]) => farmNeeds(m, p)[0]), ['queue', 'queue', 'control', 'control']);
  assert.deepEqual(['GET', 'HEAD', 'PUT', 'DELETE', undefined].map((method) => farmNeeds('POST', '/api/storage/presign', { method })[0]), ['watch', 'watch', 'queue', 'control', 'queue']);
});

test('nobody makes a key that promises more than they may do', () => {
  assert.deepEqual(['read', 'feed', 'submit', 'control'].map((s) => mayMakeKey(['watch'], s)), [true, true, false, false]);
  assert.deepEqual(['read', 'submit', 'control'].map((s) => mayMakeKey(['watch', 'queue'], s)), [true, true, false]);
  assert.ok(mayMakeKey(RIGHTS, 'control') && !mayMakeKey([], 'read') && !mayMakeKey(RIGHTS, 'other'));
  assert.ok(!covers(RIGHTS, 'owner') && covers(['inventory'], ['control', 'inventory']) && !covers(['watch'], ['queue']));
});

const DB = process.env.OPHQ_TEST_DATABASE_URL;
const at = (n) => `${n}@rights.test`;
const OWNER = at('owner'), VIEWER = at('viewer'), SENDER = at('sender'), RUNNER = at('runner'), STOCK = at('stock'), OLD = at('old'), GONE = at('gone');

describe('the running server', { skip: DB ? false : 'OPHQ_TEST_DATABASE_URL is not set' }, () => {
  let engine, child, base, hubKey, pg;
  // A database of its own: the list of people is the whole farm's, and other test files run beside this one.
  const name = `rights_${process.pid}`;
  const url = DB && Object.assign(new URL(DB), { pathname: '/' + name }).href;
  const sql = async (at, ...q) => { const c = new pg.Client({ connectionString: at }); await c.connect(); try { return await c.query(...q); } finally { await c.end(); } };
  const keys = {};
  let seen = [], sent = null, refuse = null;
  let log = '';
  const PEOPLE = { [VIEWER]: 'all', [SENDER]: 'all', [RUNNER]: 'all', [STOCK]: 'all', [OLD]: 'all', [GONE]: 'all' };
  const GIVEN = { [VIEWER]: ['watch'], [SENDER]: ['watch', 'queue'], [RUNNER]: ['watch', 'queue', 'control'], [STOCK]: ['watch', 'inventory'], [GONE]: ['watch', 'queue', 'control'] };

  const as = (who) => (/^ophq/.test(who) ? { authorization: `Bearer ${who}`, 'x-api-key': who } : { 'x-authentik-email': who, 'x-ophq-gateway': GATEWAY });
  const ask = (who, method, path, body) => fetch(base + path, { method,
    headers: { ...as(who), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const push = (rights, people = PEOPLE) => ask(hubKey, 'PUT', '/api/team/printer-access', { version: 1, people, owners: [OWNER], ...(rights ? { rights } : {}) });
  const plate = () => { const f = new FormData(); f.append('file', new Blob(['G28']), 'cube.gcode'); f.append('print', 'true'); return f; };
  const E = '/api/engine/api/v1';

  // What each person tries. Nothing here reaches a printer: the engine is a stand-in that only takes notes.
  const TRIES = {
    look: ['GET', `${E}/printers/1/status`],
    fresh: ['POST', `${E}/printers/1/refresh-status`],
    pause: ['POST', `${E}/printers/1/print/pause`],
    'pause, disguised': ['POST', `${E}/printers/%31/print/pause`],
    heat: ['POST', `${E}/printers/1/temperature/bed?target=60`],
    ready: ['POST', `${E}/printers/1/clear-plate`],
    'stop a job': ['POST', `${E}/queue/5/stop`],
    'farm settings': ['PATCH', `${E}/settings`, { currency: 'EUR' }],
    'add a job': ['POST', `${E}/queue/`, { library_file_id: 1, printer_id: 1 }],
    'order the queue': ['POST', `${E}/queue/reorder`, { items: [] }],
    'cancel a waiting job': ['POST', `${E}/queue/5/cancel`],
    slice: ['POST', `${E}/library/files/1/slice`, {}],
    'edit a spool': ['PATCH', `${E}/inventory/spools/3`, { note: 'x' }],
    'an engine key': ['POST', `${E}/api-keys/`, { name: 'x' }],
    'the engine sign-in': ['POST', `${E}/auth/setup`, {}]
  };
  const LOOK = ['look', 'fresh'];
  const SEND = [...LOOK, 'add a job', 'order the queue', 'cancel a waiting job', 'slice'];
  const RUN = [...SEND, 'pause', 'pause, disguised', 'heat', 'ready', 'stop a job', 'farm settings', 'edit a spool'];
  // A key is refused outright on an address written in disguise (apikeys.js).
  const byKey = (list) => list.filter((x) => x !== 'pause, disguised').sort();
  const tried = async (who) => {
    const ok = [];
    for (const [name, [method, path, body]] of Object.entries(TRIES)) {
      seen = [];
      const r = await ask(who, method, path, body);
      assert.ok([200, 403].includes(r.status), `${who}: ${name} answered ${r.status}`);
      if (r.status === 200) ok.push(name);
      else assert.deepEqual(seen, [], `${who}: ${name} was refused but reached the engine`);
    }
    return ok.sort();
  };

  before(async () => {
    pg = (await import('pg')).default;
    await sql(DB, `CREATE DATABASE ${name}`);
    engine = Fastify();
    engine.addContentTypeParser(/^multipart\/form-data/, { parseAs: 'buffer' }, (req, body, done) => done(null, body));
    engine.get('/api/v1/printers/', async () => [{ id: 1, name: 'P1', is_active: true }, { id: 2, name: 'P2', is_active: true }]);
    // What names no printer in its address: jobs, alarms, plugs, archives and maintenance, on printer 1 or 2, and job 7 on none yet.
    const JOBS = [{ id: 5, printer_id: 1, batch_id: 1 }, { id: 6, printer_id: 2, batch_id: 2 }, { id: 7, printer_id: null, batch_id: null }];
    engine.get('/api/v1/queue/', async () => JOBS);
    engine.get('/api/v1/queue/:id', async (req, reply) => JOBS.find((j) => j.id === Number(req.params.id)) || reply.code(404).send({}));
    for (const kind of ['alarms', 'smart-plugs', 'archives']) engine.get(`/api/v1/${kind}/:id`, async (req) => ({ id: Number(req.params.id), printer_id: Number(req.params.id) }));
    engine.get('/api/v1/maintenance/overview', async () => [1, 2].map((n) => ({ printer_id: n, maintenance_items: [{ id: n, printer_id: n }] })));
    engine.post('/api/v1/library/files', async (req) => { seen.push(req.url); sent = req.body.toString('latin1'); return { id: 9, name: 'cube.gcode' }; });
    engine.post('/api/v1/library/files/add-to-queue', async (req, reply) => { seen.push(`POST ${req.url}`); if (refuse === 500) return reply.code(500).send({}); return refuse ? { added: [], errors: [{ file_id: 9, error: refuse }] } : { ok: true }; });
    engine.setNotFoundHandler(async (req, reply) => { if (req.method !== 'GET') seen.push(`${req.method} ${req.url}`); return reply.code(200).send({ ok: true }); });
    const engineUrl = await engine.listen({ host: '127.0.0.1', port: 0 });
    const port = 20000 + Math.floor(Math.random() * 20000);
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [SRC], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, PORT: String(port), DATABASE_URL: url,
      SESSION_SECRET: 'x'.repeat(40), OPHQ_GATEWAY_SECRET: GATEWAY, OPHQ_TEAM_MODE: '1', OPHQ_ENGINE_URL: engineUrl, OPHQ_GO2RTC_URL: 'http://127.0.0.1:9', OPHQ_PUBLIC_URL: base } });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
    for (let i = 0; ; i++) {
      if (await fetch(base + '/api/health').then((r) => r.ok).catch(() => false)) break;
      if (i > 120 || child.exitCode !== null) throw new Error('the server did not start:\n' + log.slice(-3000));
      await new Promise((r) => setTimeout(r, 250));
    }
    const { rows } = await sql(url, 'INSERT INTO users (email, is_owner) VALUES ($1, true) RETURNING id', [OWNER]);
    await sql(url, "INSERT INTO instances (user_id, subdomain, db_name, status) VALUES ($1, 'single', 'x', 'running')", [rows[0].id]);
    hubKey = (await (await ask(OWNER, 'POST', '/api/api-keys', { scope: 'control' })).json()).token;
    assert.deepEqual(await (await push(GIVEN)).json(), { rights: true });
    for (const who of [RUNNER, SENDER, GONE]) keys[who] = (await (await ask(who, 'POST', '/api/api-keys', { scope: who === SENDER ? 'submit' : 'control' })).json()).token;
    // A browser extension key, as they were made until January 2027: it keeps working, and is listed with the others.
    keys.ext = 'ophqx_' + 'e'.repeat(32);
    const { rows: [runner] } = await sql(url, 'SELECT id FROM users WHERE email = $1', [RUNNER]);
    await sql(url, "INSERT INTO printhost_tokens (token, user_id, label, kind, token_id) VALUES ($1, $2, 'x', 'extension', 'old-ext')", [keys.ext, runner.id]);
    keys.read = (await (await ask(RUNNER, 'POST', '/api/api-keys', { scope: 'read' })).json()).token;
    keys.feed = (await (await ask(RUNNER, 'POST', '/api/api-keys', { scope: 'feed' })).json()).token;
    for (const [k, v] of Object.entries(keys)) assert.match(String(v), /^ophq/, k);
  });
  after(async () => { child?.kill('SIGKILL'); await engine?.close(); await sql(DB, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); });

  test('each person does what their permissions say, and an owner everything', async () => {
    assert.deepEqual(await tried(VIEWER), [...LOOK].sort());
    assert.deepEqual(await tried(SENDER), [...SEND].sort());
    assert.deepEqual(await tried(RUNNER), [...RUN].sort());
    assert.deepEqual(await tried(STOCK), [...LOOK, 'edit a spool'].sort());
    assert.deepEqual(await tried(OLD), [...LOOK].sort(), 'in the list, with no rights sent');
    assert.deepEqual(await tried(at('stranger')), [], 'not in the list');
    for (const [who, all] of [[OWNER, [...RUN].sort()], [hubKey, byKey(RUN)]]) assert.deepEqual((await tried(who)).filter((t) => !/^an engine key|^the engine/.test(t)), all);
    assert.equal((await ask(OWNER, 'POST', `${E}/api-keys/`, {})).status, 200);
  });

  test('a farm of a team makes no invite codes: nobody could use one', async () => {
    const no = await ask(OWNER, 'POST', '/api/admin/invites', { email: 'new@x.test' });
    assert.equal(no.status, 409);
    assert.match((await no.json()).error, /People page/);
    assert.equal((await (await ask(OWNER, 'GET', '/api/me')).json()).team, true);
    assert.deepEqual((await (await ask(OWNER, 'GET', '/api/admin/invites')).json()).invites, []);
    assert.equal((await ask(VIEWER, 'POST', '/api/admin/invites', {})).status, 403);
  });

  test('a refusal says what is missing, and /api/me says what each person has', async () => {
    const no = await ask(VIEWER, 'POST', `${E}/printers/1/print/pause`);
    assert.deepEqual([no.status, (await no.json()).needs], [403, ['control']]);
    const me = async (who) => (await (await ask(who, 'GET', '/api/me')).json()).rights;
    assert.deepEqual(await me(VIEWER), ['watch']);
    assert.deepEqual(await me(SENDER), ['watch', 'queue']);
    assert.deepEqual(await me(OWNER), RIGHTS);
    assert.deepEqual(await me(keys[SENDER]), ['watch', 'queue']);
  });

  test("the farm's own routes: batches, storage, OrcaSlicer, keys", async () => {
    const may = async (who, method, path, body) => (await ask(who, method, path, body)).status !== 403;
    const batch = { file_id: 1, printers: [{ id: 1 }] };
    for (const [who, send] of [[VIEWER, false], [STOCK, false], [OLD, false], [SENDER, true], [RUNNER, true]]) {
      assert.equal(await may(who, 'POST', '/api/storage/presign', { method: 'PUT', key: 'a' }), send, `${who} storage`);
      assert.equal(await may(who, 'POST', '/api/storage/rescan'), send, `${who} rescan`);
      assert.equal(await may(who, 'POST', '/api/slicer/addon-key'), send, `${who} add-on key`);
      assert.equal(await may(who, 'POST', '/api/slicer/printhost-key'), send, `${who} print host key`);
      assert.equal(await may(who, 'POST', '/api/storage/presign', { method: 'DELETE', key: 'a' }), who === RUNNER, `${who} deletes`);
      if (!send) assert.equal(await may(who, 'POST', '/api/batch', batch), false, `${who} batch`);
      assert.equal(await may(who, 'POST', '/api/api-keys', { scope: 'control' }), who === RUNNER, `${who} control key`);
      assert.equal(await may(who, 'POST', '/api/api-keys', { scope: 'submit' }), send, `${who} submit key`);
      assert.equal(await may(who, 'POST', '/api/api-keys', { scope: 'read' }), true, `${who} read key`);
      assert.equal(await may(who, 'PUT', '/api/printer-automation', {}), false, `${who} automation`);
    }
    assert.equal(await may(OWNER, 'PUT', '/api/printer-automation', {}), true);
  });

  test('a key is worth what its person may do now', async () => {
    assert.deepEqual(await tried(keys[RUNNER]), byKey(RUN));
    assert.deepEqual(await tried(keys[SENDER]), [...LOOK.slice(0, 1), 'add a job', 'slice'].sort(), 'a submit key, held to its scope and its person');
    assert.equal((await ask(keys[GONE], 'POST', `${E}/printers/1/print/pause`)).status, 200);
    // They become a viewer, then leave the team: the same key follows. The farm keeps a list for 3 seconds.
    await push({ ...GIVEN, [GONE]: ['watch'], [RUNNER]: ['watch'] });
    assert.deepEqual(await tried(keys[GONE]), [...LOOK].sort());
    for (const path of ['/printhost/api/files/local', '/printhost/p/1/api/files/local', '/printhost/server/files/upload']) {
      seen = [];
      assert.equal((await ask(keys.ext, 'POST', path, plate())).status, 403, path);
      assert.deepEqual(seen, []);
    }
    assert.equal((await ask(keys.ext, 'GET', '/printhost/printers')).status, 200);
    for (const [path, body] of [['/printhost/tags/link', { spool_id: 3, tag_uid: '04A1B2C3D4E5F6' }], ['/api/pub/v1/storage/rescan', undefined]]) assert.equal((await ask(keys.ext, 'POST', path, body)).status, 403, path);
    const { [GONE]: _, ...left } = PEOPLE;
    await push(GIVEN, left);
    for (const [method, path] of [['GET', `${E}/printers/`], ['POST', `${E}/printers/1/print/pause`]]) assert.equal((await ask(keys[GONE], method, path)).status, 403);
    await push(GIVEN);
    assert.equal((await ask(keys.ext, 'POST', '/printhost/api/files/local', plate())).status, 201);
  });

  test('a browser extension key from before is listed with its person\'s keys, and no new one is made', async () => {
    const listed = await (await ask(RUNNER, 'GET', '/api/api-keys')).json();
    assert.deepEqual(listed.find((k) => k.id === 'old-ext') && { ...listed.find((k) => k.id === 'old-ext'), createdAt: null, lastUsedAt: null },
      { id: 'old-ext', label: 'x', scope: 'extension', prefix: 'ophqx_', createdAt: null, lastUsedAt: null, expiresAt: null });
    assert.ok(!JSON.stringify(listed).includes(keys.ext));
    assert.equal((await ask(RUNNER, 'POST', '/api/access-keys', { label: 'y' })).status, 404);
  });

  test('PrusaSlicer sends to it as to a Prusa printer', async () => {
    const put = (who, path, more = {}) => fetch(base + path, { method: 'PUT', body: Buffer.from([0x47, 0x43, 0x44, 0x45, 0, 13, 10, 0xff]),
      headers: { ...as(who), 'content-type': 'text/x.gcode', overwrite: '?1', ...more }, signal: AbortSignal.timeout(20000) });
    assert.equal((await (await ask(keys.ext, 'GET', '/printhost/api/version')).json()).capabilities['upload-by-put'], true);
    const [place] = (await (await ask(keys.ext, 'GET', '/printhost/p/1/api/v1/storage')).json()).storage_list;
    assert.deepEqual([place.path, place.read_only, place.available], ['/local', false, true]);
    seen = []; sent = null;
    const up = await put(keys.ext, '/printhost/p/1/api/v1/files/local/parts/Cube%20%232.bgcode');
    assert.equal(up.status, 201); assert.deepEqual((await up.json()).openprinthq, { file_id: 9, queued: false, queue_error: null, printer_id: 1 });
    assert.deepEqual(seen, ['/api/v1/library/files']);
    assert.ok(sent.includes('filename="Cube #2.bgcode"') && sent.includes('GCDE\0\r\n\xff\r\n--ophq-'));
    assert.equal((await (await put(keys.ext, '/printhost/api/v1/files/local/a.gcode', { 'print-after-upload': '?1' })).json()).openprinthq.queued, true);
    assert.equal(seen.at(-1), 'POST /api/v1/library/files/add-to-queue');
    seen = [];
    for (const who of [keys.read, keys.feed]) assert.equal((await put(who, '/printhost/api/v1/files/local/a.gcode')).status, 403);
    assert.equal((await put('ophqk_wrong', '/printhost/api/v1/files/local/a.gcode')).status, 401);
    assert.equal((await put(keys.ext, '/printhost/api/v1/files/local/')).status, 400);
    assert.deepEqual(seen, []);
  });

  test('a plate the queue refuses is an error in the slicer, not a success', async () => {
    const send = (path, body) => fetch(base + path, { method: 'POST', headers: { ...as(keys.ext), 'content-type': 'multipart/form-data; boundary=x' }, body, signal: AbortSignal.timeout(20000) });
    const form = (print) => `--x\r\nContent-Disposition: form-data; name="file"; filename="cube.gcode"\r\n\r\nG28\r\n--x\r\nContent-Disposition: form-data; name="print"\r\n\r\n${print}\r\n--x--\r\n`;
    refuse = 'Not a sliced file';
    try {
      for (const path of ['/printhost/api/files/local', '/printhost/server/files/upload']) {
        const no = await send(path, form('true')), said = await no.json();
        assert.equal(no.status, 409, path);
        assert.equal(said.error, 'cube.gcode is not in the print queue: Not a sliced file. The file is in Loose files.');
        assert.deepEqual(said.openprinthq, { file_id: 9, queued: false, queue_error: 'Not a sliced file', printer_id: null });
        assert.equal((await send(path, form('false'))).status, 201, 'only uploaded: nothing was asked of the queue');
      }
      refuse = 500;
      assert.match((await (await send('/printhost/api/files/local', form('true'))).json()).error, /queue rejected \(500\)/);
    } finally { refuse = null; }
    assert.equal((await send('/printhost/api/files/local', form('true'))).status, 201);
  });

  test('a read key and a feed key send nothing through the print host', async () => {
    seen = [];
    for (const k of [keys.read, keys.feed]) assert.equal((await ask(k, 'POST', '/printhost/api/files/local', plate())).status, 403);
    assert.equal((await ask(keys.read, 'GET', '/printhost/printers')).status, 200);
    assert.deepEqual(seen, []);
  });

  test("the filaments take a key too: the hub reads them for the desktop app", async () => {
    // There is no slicing service here, so a list that got past the door ends in an error of its own.
    for (const who of [hubKey, keys[SENDER], RUNNER]) assert.ok(![401, 403, 404].includes((await ask(who, 'GET', '/api/filaments/orca')).status));
    assert.equal((await ask('ophqk_wrong', 'GET', '/api/filaments/orca')).status, 401);
    assert.equal((await ask(hubKey, 'DELETE', '/api/filaments/9')).status, 404);
    assert.equal((await ask(keys[SENDER], 'DELETE', '/api/filaments/9')).status, 403);
  });

  test('no printers, no work: until an owner picks one, and then only that one', async () => {
    const mine = (printers) => push(GIVEN, { ...PEOPLE, [RUNNER]: printers });
    await mine([]);
    assert.deepEqual(await (await ask(RUNNER, 'GET', `${E}/printers/`)).json(), []);
    assert.equal((await ask(RUNNER, 'GET', `${E}/printers/1/status`)).status, 404);
    const no = await ask(RUNNER, 'POST', `${E}/queue/`, { library_file_id: 1 });
    assert.deepEqual([no.status, (await no.json()).error], [403, NO_PRINTERS]);
    assert.equal((await (await ask(keys[RUNNER], 'POST', `${E}/printers/1/print/pause`)).json()).error, NO_PRINTERS);
    assert.deepEqual((await (await ask(RUNNER, 'GET', '/api/me')).json()).printerAccess, []);
    seen = [];
    await mine([2]);
    const go = async (method, path, body) => (await ask(RUNNER, method, E + path, body)).status;
    // Jobs 5 and 6 are on printers 1 and 2, job 7 waits for any printer. Alarms, plugs and tasks likewise.
    assert.equal(await go('POST', '/printers/1/print/pause'), 404);
    assert.equal(await go('POST', '/printers/+1/print/pause'), 400);
    for (const [method, path, body] of [['POST', '/queue/5/stop'], ['POST', '/queue/5/cancel'], ['PATCH', '/queue/5', { position: 1 }], ['DELETE', '/queue/5'],
      ['PATCH', '/queue/bulk', { item_ids: [6, 5], position: 1 }], ['POST', '/queue/reorder', { items: [{ id: 6, position: 1 }, { id: 5, position: 2 }] }],
      ['DELETE', '/queue/batches/1'], ['POST', '/filament-matching/queue/5/mapping', {}], ['POST', '/alarms/1/ack'], ['POST', '/smart-plugs/1/control', { action: 'off' }],
      ['POST', '/maintenance/items/1/perform', {}], ['DELETE', '/archives/1'], ['POST', '/queue/printer/1/resume'], ['GET', '/bulk/printer-statuses?ids=2,1']]) {
      assert.equal(await go(method, path, body), 404, `${method} ${path}`);
    }
    for (const [method, path] of [['POST', '/queue/history/clear'], ['POST', '/queue/model/H2D/resume'], ['DELETE', '/maintenance/log']]) assert.equal(await go(method, path), 403, path);
    assert.deepEqual(seen.filter((x) => !x.startsWith('GET')), [], 'the engine heard of none of it');
    for (const [method, path, body] of [['POST', '/printers/2/print/pause'], ['POST', '/queue/6/stop'], ['POST', '/queue/7/cancel'], ['POST', '/queue/reorder', { items: [{ id: 6, position: 1 }, { id: 7, position: 2 }] }],
      ['DELETE', '/queue/batches/2'], ['POST', '/alarms/2/ack'], ['POST', '/smart-plugs/2/control', { action: 'off' }], ['POST', '/maintenance/items/2/perform', {}]]) {
      assert.equal(await go(method, path, body), 200, `${method} ${path}`);
    }
    await push(GIVEN);
    assert.equal(await go('POST', '/queue/5/stop'), 200);
  });

  test('an older hub that sends no rights leaves everyone watching, and says so', async () => {
    assert.deepEqual(await (await push(null)).json(), { rights: false });
    assert.deepEqual(await tried(RUNNER), [...LOOK].sort());
    assert.equal((await ask(OWNER, 'POST', `${E}/printers/1/print/pause`)).status, 200);
    await push(GIVEN);
    assert.deepEqual(await tried(RUNNER), [...RUN].sort());
  });
});
