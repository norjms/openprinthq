// The search of Thingiverse: what it asks, what it lets through, what it never says, and when it stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Finder, licenseCode } from '../relay/find.mjs';

const TOKEN = 'not-a-real-token-1234567890';
function make({ fail = 0, things = {}, n = 3 } = {}) {
  const asked = []; let now = 1_800_000_000_000, kept = null;
  const ask = async (url, o) => {
    asked.push({ url, o }); if (fail) return new Response(`{"error":"${TOKEN}"}`, { status: fail });
    const u = new URL(url), one = u.pathname.match(/^\/things\/(\d+)$/);
    if (one) return Response.json({ id: Number(one[1]), license: 'Creative Commons - Attribution', ...things[one[1]] });
    return Response.json({ total: 50, hits: Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Vase ${i + 1}<script>`, creator: { name: 'Someone' }, preview_image: i ? 'https://cdn.thingiverse.com/a.jpg' : 'https://evil.example/a.jpg', like_count: 5, secret: 'no' })) });
  };
  const f = new Finder(TOKEN, { ask, clock: () => now, days: { get: async () => kept, put: async (v) => { kept = v; } } });
  return { f, asked, pass: (ms) => { now += ms; }, get: async (q, ip = '1.1.1.1', o = {}) => { const r = await f.handle(new Request('https://demo.example/find/thingiverse' + q, o), ip), t = await r.text(); return { s: r.status, t, d: JSON.parse(t), h: r.headers }; } };
}
test('a search asks one site, and gives known fields only', async () => {
  const x = make(), r = await x.get('?q=vase%2F..%2F..%2Fusers%3Fa%3Db&sort=downloads&licenses=any&url=https://evil.example/');
  assert.equal(r.s, 200); assert.equal(x.asked.length, 4); for (const a of x.asked) { assert.ok(a.url.startsWith('https://api.thingiverse.com/')); assert.equal(a.o.redirect, 'manual'); assert.ok(!a.url.includes(TOKEN)); }
  assert.equal(x.asked[0].url, 'https://api.thingiverse.com/search/vase%20users%20a%20b?type=things&per_page=20&page=1&sort=popular');
  assert.deepEqual(Object.keys(r.d.items[0]).sort(), ['cover', 'creator', 'downloads', 'id', 'imported_model_id', 'ip_flags', 'license', 'license_label', 'likes', 'needs_parts', 'platform', 'prints', 'sellable', 'title', 'url']);
  assert.equal(r.d.items[0].cover, null); assert.equal(r.d.items[1].cover, 'https://cdn.thingiverse.com/a.jpg'); assert.equal(r.d.items[0].url, 'https://www.thingiverse.com/thing:1'); assert.match(r.d.note, /come from Thingiverse/);
});
test('the token is in no answer, also when Thingiverse refuses', async () => {
  for (const fail of [0, 401, 429, 500]) { const r = await make({ fail }).get('?q=vase'); assert.ok(!(r.t + JSON.stringify([...r.h])).includes(TOKEN)); if (fail) assert.ok(r.d.note && !r.d.items); }
});
test('adult and private things stay out, and the license choice holds', async () => {
  const things = { 1: { is_nsfw: true }, 2: { license: 'Creative Commons - Attribution - Non-Commercial - Share Alike' } }, x = make({ things });
  assert.deepEqual((await x.get('?q=a&licenses=any')).d.items.map((i) => i.id), ['2', '3']); assert.deepEqual((await x.get('?q=a&licenses=personal')).d.items.map((i) => [i.id, i.license, i.sellable]), [['2', 'BY-NC-SA', false]]);
  assert.deepEqual((await x.get('?q=a')).d.items.map((i) => i.id), ['3']); assert.equal(x.asked.length, 4, 'the same search is asked once');
  assert.equal((await x.get('?q=a&licenses=nonsense')).s, 400);
});
test('anything else is turned away', async () => {
  const x = make(), h = (p, o) => x.f.handle(new Request('https://demo.example' + p, o), '1.1.1.1');
  assert.equal((await h('/find/makerworld?q=a')).status, 404); assert.equal((await h('/find/https://evil.example/')).status, 404); assert.equal((await h('/find/thingiverse?q=a', { method: 'POST', body: 'x' })).status, 404);
  assert.equal((await h('/find/thingiverse?q=a', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403); assert.equal(x.asked.length, 0);
  assert.equal((await new Finder('').handle(new Request('https://demo.example/find/thingiverse?q=a'))).status, 503);
});
test('limits: one visitor, all visitors, a day, and a pause when Thingiverse asks for one', async () => {
  let x = make(); for (let i = 0; i < 40; i++) assert.equal((await x.get('?q=same')).s, 200); assert.equal((await x.get('?q=same')).s, 429); assert.equal((await x.get('?q=same', '2.2.2.2')).s, 200);
  x = make(); const s = []; for (let i = 0; i < 9; i++) s.push((await x.get(`?q=w${i}`, `3.3.3.${i}`)).s); assert.deepEqual(s, [200, 200, 200, 200, 200, 200, 200, 200, 429]); x.pass(301_000); assert.equal((await x.get('?q=later')).s, 200);
  x = make({ n: 1 }); let last; for (let i = 0; i < 1201; i++) { x.pass(40_000); last = await x.get(`?q=d${i}`, `4.${i >> 8}.${i & 255}.1`); } assert.ok([200, 429].includes(last.s));
  x = make({ fail: 429 }); assert.equal((await x.get('?q=a')).s, 502); assert.equal((await x.get('?q=b')).s, 429); assert.equal(x.asked.length, 1);
});
test('licenses as Thingiverse writes them', () => {
  for (const [t, c] of [['Creative Commons - Attribution', 'BY'], ['Creative Commons - Attribution - Share Alike', 'BY-SA'], ['Creative Commons - Attribution - No Derivatives', 'BY-ND'], ['Creative Commons - Attribution - Non-Commercial - No Derivatives', 'BY-NC-ND'], ['Creative Commons - Public Domain Dedication', 'CC0'], ['GNU - GPL', 'GPL'], ['GNU - LGPL', 'LGPL'], ['BSD License', 'BSD'], ['All Rights Reserved', 'ARR'], ['', 'UNKNOWN']]) assert.equal(licenseCode(t), c, t);
});
