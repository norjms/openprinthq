// The demo's stand-in, on the recorded data that is published: what it refuses, what it keeps, and the reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createSim, RESET_MS } from '../src/sim.js';
import { findPrivate } from '../tools/private.mjs';

const text = gunzipSync(readFileSync(new URL('../snapshot/data.json.gz', import.meta.url))).toString();
const allow = JSON.parse(readFileSync(new URL('../tools/private-allow.json', import.meta.url), 'utf8'));
const E = '/apps/farm/api/engine/api/v1', T0 = 500_000 * RESET_MS + 60_000;
const fresh = () => { const s = createSim(JSON.parse(text)); return { s, get: (url, o = {}) => s.handle({ url }, { now: T0, ...o }), send: (method, url, body, o = {}) => s.handle({ method, url, body: body && JSON.stringify(body) }, { now: T0, ...o }) }; };
const kind = (r) => r.headers?.['x-ophq-demo'];

test('the recorded data holds nothing private', () => assert.deepEqual(findPrivate(text, Array.isArray(allow) ? allow : allow.snapshot || Object.keys(allow)), []));

test('every way to act on a printer is refused as a printer action', () => {
  const { send } = fresh();
  for (const [m, p] of [['POST', '/printers/1/print/stop'], ['POST', '/printers/1/print/pause'], ['POST', '/printers/3/print/resume'], ['POST', '/printers/1/gcode'], ['POST', '/printers/1/light?on=true'], ['POST', '/printers/1/clear-plate'],
    ['POST', '/queue/1/start'], ['POST', '/library/files/add-to-queue'], ['POST', '/library/files/3/print'], ['POST', '/archives/3/reprint']]) {
    const r = send(m, E + p, {}); assert.equal(r.status, 403, `${m} ${p}`); assert.equal(kind(r), 'printer', `${m} ${p}`);
  }
});
test('uploads are refused, whatever the address', () => {
  const { send } = fresh();
  for (const p of [`${E}/library/files`, `${E}/archives/upload`, '/api/models/import', '/api/uploads']) { const r = send('POST', p, null); assert.equal(r.status, 403, p); assert.ok(kind(r), p); }
});
test('a write nobody thought of is refused', () => {
  const { send } = fresh();
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const p of ['/api/brand/new/thing', `${E}/something/else`, '/apps/farm/api/api-keys', '/api/keys', '/api/settings/users']) { const r = send(m, p, {}); assert.equal(r.status, 403, `${m} ${p}`); assert.ok(kind(r)); }
});
test('an address the recording does not have answers 404, never an error with details', () => { const { get } = fresh(); for (const p of ['/api/secret', `${E}/users`, '/api/../../etc/passwd']) { const r = get(p); assert.ok([404, 403].includes(r.status), `${p} ${r.status}`); assert.ok((r.body || '').length < 300); } });
test('everything goes back at the reset', () => {
  const { s, get } = fresh(); const url = `${E}/printers/`;
  const before = get(url).body, n = s.ops.length; s.ops.push({ m: 'POST', u: '/x' });
  const after = s.handle({ url }, { now: T0 + RESET_MS });
  assert.equal(n, 0); assert.equal(s.ops.length, 0); assert.equal(JSON.parse(after.body).length, JSON.parse(before).length);
});
test("the live feed shows the real print's name and picture only while it is printing", () => {
  const { get } = fresh();
  const st = (state) => ({ at: T0 - 1000, state: { status: { 1: { connected: true, state, subtask_name: 'Real part', has_picture: true, temperatures: {}, ams: [], vt_tray: [] } }, spools: [], stats: {}, cameras: false, cams: [], pics: [1] } });
  assert.equal(JSON.parse(get(`${E}/printers/1/status`, { feed: st('RUNNING') }).body).subtask_name, 'Real part');
  assert.match(JSON.parse(get(`${E}/printers/1/status`, { feed: st('FINISH') }).body).subtask_name, /^Example: /);
  for (const p of [`${E}/archives/`, '/api/models', `${E}/library/files`, '/api/orders']) assert.ok(!(get(p, { feed: st('RUNNING') }).body || '').includes('Real part'), p);
});
test('no camera picture when cameras are off', () => { const { get } = fresh(); const r = get('/apps/farm/api/cameras/frame.jpeg?src=p1', { feed: { at: T0, state: { status: {}, cameras: false, cams: [1], pics: [] } } }); assert.match(r.body, /<svg/); assert.ok(!r.feed); });
test('a camera that is on but has no picture yet says so on every page; one that is off says off', () => {
  const { get } = fresh(), feed = { at: T0, state: { status: {}, cameras: true, cams: [3], starting: [1], pics: [] } };
  for (const [n, name] of [[1, 'H2D'], [5, 'H2C']]) for (const p of [`${E}/printers/${n}/camera/snapshot`, `/apps/farm/api/cameras/frame.jpeg?src=p${n}`, `/api/mobile/v1/printers/${name}/snapshot`]) {
    const r = get(p, { feed }); assert.equal(r.sign, n === 1 ? 'starting' : 'off', p); assert.match(r.body, n === 1 ? />starting</ : />off</);
  }
  assert.equal(get(`${E}/printers/3/camera/snapshot`, { feed }).feed, 'cam');
  assert.equal(get(`${E}/printers/1/camera/snapshot`, { feed: { at: T0, state: { ...feed.state, cameras: false } } }).sign, 'off');
});
