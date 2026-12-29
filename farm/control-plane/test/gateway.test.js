// The gateway secret (gateway.js): closed when it is not set, and in the header only.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromGateway, vouched } from '../src/gateway.js';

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

  test('no query reaches the log', async () => {
    await status(`${open}/api/me?gw=${S}`);
    assert.ok(logs.get(open).includes('/api/me'));
    assert.ok(!/[?&]gw=/.test(logs.get(open)));
  });
});
