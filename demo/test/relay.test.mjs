import test from 'node:test';
import assert from 'node:assert/strict';
import { Relay } from '../relay/relay.mjs';

const KEY = 'k'.repeat(40), JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
function make(key = KEY) {
  const held = new Map(); let now = 1_800_000_000_000;
  const r = new Relay({ list: async () => [...held.values()], put: async (id, v) => held.set(id, v), delete: async (id) => held.delete(id) }, key, () => now);
  const get = (p) => r.handle(new Request('https://demo.example' + p));
  const post = (p, body, h = {}) => r.handle(new Request('https://demo.example' + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) }), h.ip || '1.1.1.1');
  const home = (p, body, k = KEY) => post(p, body, { authorization: `Bearer ${k}` });
  const say = (body, h) => post('/feed/suggest', { kind: 'suggestion', text: 'Please add a dark mode', took: 9000, page: '/orders', ...body }, { origin: 'https://demo.example', ...h });
  return { r, held, get, post, home, say, pass: (ms) => { now += ms; } };
}
const state = { cameras: true, cams: [1], pics: [2], status: {} };

test('only the program at home may push, and it is told whether anyone is watching', async () => {
  const x = make();
  for (const k of ['', 'x', 'k'.repeat(39)]) assert.equal((await x.home('/feed/push', { state }, k)).status, 401);
  assert.equal((await x.get('/feed/state')).status, 204);
  assert.deepEqual(await (await x.home('/feed/push', { state, pictures: { 'cam/1': JPEG, 'pic/2': JPEG } })).json(), { ok: true, watched: true, have: ['pic/2'], held: 0 });
  assert.deepEqual((await (await x.get('/feed/state')).json()).state, state);
  x.pass(61_000);
  assert.equal((await (await x.home('/feed/push', { state })).json()).watched, false);
});
test('without a proper key nobody may push', async () => { for (const k of [undefined, '', 'short']) assert.equal((await make(k).home('/feed/push', { state }, k ?? 'undefined')).status, 401); });
test('old camera pictures and old status are gone', async () => {
  const x = make(); await x.home('/feed/push', { state, pictures: { 'cam/1': JPEG, 'pic/2': JPEG } });
  assert.equal((await x.get('/feed/cam/1.jpg')).status, 200);
  x.pass(46_000);
  assert.equal((await x.get('/feed/cam/1.jpg')).status, 404);
  assert.equal((await x.get('/feed/pic/2.jpg')).status, 200, "a print's picture lasts as long as the status");
  x.pass(46_000);
  assert.equal((await x.get('/feed/pic/2.jpg')).status, 404);
  assert.equal((await x.get('/feed/state')).status, 204);
});
test('the camera switch drops every camera picture at once', async () => {
  const x = make(); await x.home('/feed/push', { state, pictures: { 'cam/1': JPEG } });
  await x.home('/feed/push', { state: { ...state, cameras: false }, pictures: { 'cam/1': JPEG } });
  assert.equal((await x.get('/feed/cam/1.jpg')).status, 404);
});
test('only pictures are kept as pictures', async () => {
  const x = make(); await x.home('/feed/push', { state, pictures: { 'cam/1': Buffer.from('<html>').toString('base64'), 'cam/2': '%%%', '../x': JPEG, 'cam/333': JPEG } });
  assert.equal(x.r.pictures.size, 0);
});
test('no other address does anything', async () => {
  const x = make();
  for (const p of ['/feed/', '/feed/held', '/feed/print', '/feed/cam/1', '/feed/push']) assert.ok([404, 401].includes((await x.get(p)).status), p);
  assert.equal((await x.home('/feed/control', { stop: 1 })).status, 404);
  assert.equal((await x.post('/feed/held', {})).status, 401);
  assert.equal((await x.post('/feed/picked-up', { ids: ['a'] })).status, 401);
});
test('a suggestion is held as plain text until it is picked up', async () => {
  const x = make();
  assert.equal((await x.say({ kind: 'question', email: 'Ann@Shop.example', text: 'Can it do <b>resin</b>?\u202e\u0000' })).status, 200);
  const [s] = (await (await x.home('/feed/held', {})).json()).suggestions;
  assert.deepEqual({ ...s, id: 0, at: 0 }, { id: 0, at: 0, kind: 'question', text: 'Can it do <b>resin</b>?', email: 'ann@shop.example', page: '/orders' });
  await x.home('/feed/picked-up', { ids: [s.id] });
  assert.equal(x.held.size, 0);
});
test('suggestions that are not from the form are turned away', async () => {
  const x = make();
  const code = async (b, h) => (await x.say(b, h)).status;
  assert.equal(await code({}, { origin: 'https://elsewhere.example' }), 403);
  assert.equal((await x.post('/feed/suggest', { text: 'hello there' })).status, 403);
  assert.equal(await code({ took: 10 }), 400);
  assert.equal(await code({ kind: 'admin' }), 400);
  assert.equal(await code({ kind: 'question' }, { ip: '2.2.2.2' }), 400, 'a question needs an address to answer');
  assert.equal(await code({ email: 'a@b"><script>.com' }, { ip: '2.2.2.2' }), 400);
  assert.equal(await code({ website: 'spam' }, { ip: '3.3.3.3' }), 200); assert.equal(x.held.size, 0);
  await x.say({ page: 'https://evil.example', text: 'y'.repeat(9000) }, { ip: '4.4.4.4' });
  const [s] = x.held.values(); assert.equal(s.page, '/'); assert.equal(s.text.length, 2000);
});
test('five an hour each, and a daily limit for all', async () => {
  const x = make(); const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await x.say({}, { ip: '9.9.9.9' })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
  let last; for (let i = 0; i < 300; i++) last = (await x.say({}, { ip: `8.8.${i}.1` })).status;
  assert.equal(last, 503); assert.equal(x.held.size, 200);
});
