// The gateway secret (gateway.js): closed when it is not set, in the header only, and the pass in a relayed camera's address.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromGateway, vouched, framePass, framePassFits } from '../src/gateway.js';

const S = 'made-up-gateway-secret';
const req = (headers = {}, query = {}) => ({ headers, query });

test('identity headers count only beside the secret, and never when none is set', () => {
  const who = { 'x-authentik-email': 'a@b.test' };
  assert.equal(vouched(req({ ...who, 'x-ophq-gateway': S }), 'x-authentik-email', S), 'a@b.test');
  assert.equal(vouched(req(who), 'x-authentik-email', S), null);
  assert.equal(vouched(req({ ...who, 'x-ophq-gateway': S + 'x' }), 'x-authentik-email', S), null);
  for (const h of [undefined, '', 'anything']) assert.equal(vouched(req({ ...who, 'x-ophq-gateway': h }), 'x-authentik-email', ''), null);
});

test('the secret does not count in an address', () => {
  assert.equal(fromGateway(req({}, { gw: S }), S), false);
  assert.equal(framePassFits(req({}, { gw: S }), 1, 2, S), false);
});

test('a camera pass opens one printer of one account', () => {
  const pass = framePass(1, 2, S);
  assert.ok(pass.length > 40 && !pass.includes(S));
  assert.equal(framePassFits(req({}, { pass }), 1, 2, S), true);
  assert.equal(framePassFits(req({}, { pass }), 1, 3, S), false);
  assert.equal(framePassFits(req({}, { pass }), 2, 2, S), false);
  assert.equal(framePassFits(req({}, { pass: [pass, pass] }), 1, 2, S), false);
  assert.equal(framePassFits(req(), 1, 2, S), false);
  assert.equal(framePassFits(req({}, { pass: '' }), 1, 2, ''), false);
});

// The real server, started without the secret and with it.
const DB = process.env.OPHQ_TEST_DATABASE_URL;
describe('the running server', { skip: DB ? false : 'OPHQ_TEST_DATABASE_URL is not set' }, () => {
  const children = [], name = `gateway_${process.pid}`, url = new URL(DB || 'postgresql://x/x');
  url.pathname = `/${name}`;
  let pg;
  const sql = async (text) => { const db = new pg.Client({ connectionString: DB }); await db.connect(); await db.query(text).finally(() => db.end()); };
  const logs = new Map();
  async function start(secret) {
    const port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, PORT: String(port), DATABASE_URL: url.href, SESSION_SECRET: 'x'.repeat(40), OPHQ_TEAM_MODE: '1',
        OPHQ_ENGINE_URL: 'http://127.0.0.1:9', OPHQ_GO2RTC_URL: 'http://127.0.0.1:9', OPHQ_PUBLIC_URL: base, ...(secret ? { OPHQ_GATEWAY_SECRET: secret } : {}) } });
    children.push(child); logs.set(base, '');
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => logs.set(base, logs.get(base) + d));
    for (let i = 0; ; i++) {
      if (await fetch(base + '/api/me').then(() => true).catch(() => false)) return base;
      if (i > 120 || child.exitCode !== null) throw new Error('the server did not start:\n' + logs.get(base).slice(-3000));
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  let open, closed;
  before(async () => {
    pg = (await import('pg')).default;
    await sql(`CREATE DATABASE ${name}`);
    open = await start(S); closed = await start('');
  });
  after(async () => {
    for (const c of children) c.kill('SIGKILL');
    await sql(`DROP DATABASE ${name} WITH (FORCE)`);
  });
  const status = (url, headers = {}) => fetch(url, { headers }).then((r) => r.status);
  const forged = { 'x-authentik-email': 'owner@shop.test', 'x-authentik-groups': 'openprinthq-owners', 'x-ophq-gateway': '' };

  test('without the secret nobody is who their headers say', async () => {
    for (const path of ['/api/engine/api/v1/printers/', '/api/api-keys']) assert.equal(await status(closed + path, forged), 401, path);
    assert.equal(await status(open + '/api/api-keys', forged), 401);
    assert.notEqual(await status(open + '/api/api-keys', { ...forged, 'x-ophq-gateway': S }), 401);
  });

  test('a relayed frame needs its own pass, and no query reaches the log', async () => {
    const at = (q) => status(`${open}/api/internal/camera-relay/7/3/frame${q}`);
    assert.equal(await at(''), 403);
    assert.equal(await at(`?gw=${S}`), 403);
    assert.equal(await at(`?pass=${framePass(7, 4, S)}`), 403);
    assert.equal(await at(`?pass=${framePass(7, 3, S)}`), 409);     // let in: there is no such routed printer here
    assert.equal(await status(`${closed}/api/internal/camera-relay/7/3/frame`), 403);
    assert.ok(logs.get(open).includes('/api/internal/camera-relay/7/3/frame'));
    assert.ok(!/[?&](gw|pass)=/.test(logs.get(open)));
  });
});

test('a camera address from before, or from an earlier gateway secret, is made again; the present one and others stay', async () => {
  const { oldRelayAddress } = await import('../src/routing.js');
  const at = (q) => `http://control-plane:3000/api/internal/camera-relay/1/2/frame?${q}`;
  assert.ok(oldRelayAddress(at('gw=something'), 1, 2));
  assert.ok(oldRelayAddress(at('pass=' + framePass(1, 2, 'an earlier secret')), 1, 2));
  assert.ok(!oldRelayAddress(at('pass=' + framePass(1, 2)), 1, 2));
  assert.ok(!oldRelayAddress('http://camera.lan/snapshot.jpg', 1, 2) && !oldRelayAddress(null, 1, 2));
});
