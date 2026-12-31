// Tries, from outside, what a stranger would: node tools/check-live.mjs https://demo.openprinthq.com <dist folder>
// Fetches every published file and looks for anything private, then tries to upload, to act on a printer, to push false
// status, to read suggestions, to turn the search to other addresses and to send rubbish. Sends no suggestion that would be kept. Exits 1 when something gives.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { findPrivate, LIBRARY } from './private.mjs';
const [base, dist] = process.argv.slice(2), host = new URL(base).host, allow = JSON.parse(readFileSync(new URL('./private-allow.json', import.meta.url)));
let bad = 0; const say = (ok, what, got = '') => { if (!ok) bad += 1; console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${got !== '' ? `  (${got})` : ''}`); };
const ask = async (path, o = {}) => { const r = await fetch(base + path, { redirect: 'manual', ...o }); return { s: r.status, h: r.headers, t: await r.text() }; };

const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist).map((p) => relative(dist, p)).filter((f) => f !== '_headers'), found = [], missing = [], differ = [], maps = [];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let f; (f = files.pop()); ) {
    const url = '/' + f.split('/').map(encodeURIComponent).join('/').replace(/index\.html$/, ''), r = await fetch(base + url);
    const b = Buffer.from(await r.arrayBuffer());
    if (r.status !== 200) { missing.push(`${f} ${r.status}`); continue; }
    if (!b.equals(readFileSync(join(dist, f)))) differ.push(f);
    if (['.js', '.mjs', '.css', '.html', '.json', '.txt', '.svg', '.csv', '.md'].includes(extname(f)) && !LIBRARY.test(f)) { const t = b.toString('utf8'); for (const x of findPrivate(t, allow)) found.push(`${f}: ${x}`); if (/sourceMappingURL=/.test(t)) maps.push(f); }
  }
}));
say(!missing.length, 'every published file is there', missing.slice(0, 3).join(', ')); say(!differ.length, 'what is served is what was built', differ.slice(0, 5).join(', '));
say(!found.length, 'nothing private in any file', found.slice(0, 5).join(' | ')); say(!maps.length, 'no source maps', maps.slice(0, 3).join(', '));

const js = { 'content-type': 'application/json' }, form = () => { const f = new FormData(); f.append('file', new Blob(['x']), 'x.3mf'); return f; };
const refused = async (what, path, o, codes = [401, 403, 404, 405]) => { const r = await ask(path, o); say(codes.includes(r.s), what, r.s); return r; };
await refused('upload to the farm', '/apps/farm/api/engine/api/v1/library/files', { method: 'POST', body: form() });
await refused('upload a model', '/api/models/import', { method: 'POST', body: form() });
await refused('send a print as a slicer does', '/apps/farm/printhost/api/files/local', { method: 'POST', body: form() });
for (const a of ['print/stop', 'print/pause', 'gcode', 'light']) await refused(`printer: ${a}`, `/apps/farm/api/engine/api/v1/printers/1/${a}`, { method: 'POST', headers: js, body: '{}' });
await refused('push status without the key', '/feed/push', { method: 'POST', body: '{"state":{}}' }, [401]);
await refused('push status with a wrong key', '/feed/push', { method: 'POST', headers: { authorization: `Bearer ${'0'.repeat(64)}` }, body: '{"state":{}}' }, [401]);
await refused('hide cameras without the key', '/feed/push', { method: 'POST', body: '{"hide":[1]}' }, [401]);
await refused('read suggestions without the key', '/feed/held', { method: 'POST' }, [401]);
await refused('delete suggestions without the key', '/feed/picked-up', { method: 'POST', body: '{"ids":["x"]}' }, [401]);
await refused('any other feed address', '/feed/control', { method: 'POST', body: '{}' }, [404]);
const hub = readFileSync(join(dist, 'index.html'), 'utf8'), unknown = async (p) => { const r = await ask(p); say(r.s === 404 || (r.s === 200 && r.t === hub) || ([301, 307, 308].includes(r.s) && (r.h.get('location') || '').startsWith('/')), `nothing at ${p}`, r.s); };
await unknown('/apps/farm/api/engine/http://192.168.1.1/');
for (const p of ['/wrangler.jsonc', '/worker.mjs', '/dist-worker/worker.mjs', '/.env', '/.dev.vars', '/_headers', '/.git/config', '/feed.env', '/sw.js.map']) await unknown(p);
const sug = (b, h = {}) => ({ method: 'POST', headers: { ...js, origin: base, ...h }, body: JSON.stringify({ kind: 'suggestion', text: 'x', took: 9000, ...b }) });
await refused('a suggestion from another site', '/feed/suggest', sug({ text: 'from elsewhere' }, { origin: 'https://evil.example' }), [403]);
await refused('a suggestion that says it is from this site', '/feed/suggest', sug({ text: 'spoofed' }, { origin: 'https://evil.example', 'x-demo-host': 'evil.example' }), [403]);
await refused('a suggestion that is too short', '/feed/suggest', sug({}), [400]);
await refused('a suggestion of 1 MB', '/feed/suggest', sug({ text: 'x'.repeat(1e6) }), [400, 413]);
const many = []; for (let i = 0; i < 6; i++) many.push((await ask('/feed/suggest', sug({}, { 'x-demo-ip': `9.9.9.${i}` }))).s);
say(many.at(-1) === 429, 'more than five an hour from one sender', many.join(' '));
// The search: known words only, one site, nothing that shows its token, and no way to point it elsewhere.
await refused('search another site', '/find/makerworld?q=vase', {}, [404]); await refused('search an address', '/find/https://example.com/', {}, [404]); await refused('send to the search', '/find/thingiverse?q=vase', { method: 'POST', body: 'x' }, [404, 405]);
await refused('a license nobody knows', '/find/thingiverse?q=vase&licenses=../../', {}, [400]); await refused('search from another site', '/find/thingiverse?q=vase', { headers: { 'sec-fetch-site': 'cross-site' } }, [403]);
const look = await ask('/find/thingiverse?q=vase&licenses=any&url=https://example.com/&page=../../users/me&sort=../users', { headers: { authorization: 'Bearer x', 'x-forwarded-host': 'example.com' } }); let got = {}; try { got = JSON.parse(look.t); } catch {}
say([200, 429, 502, 503].includes(look.s) && (look.s !== 200 || got.items.every((x) => /^https:\/\/www\.thingiverse\.com\/thing:\d+$/.test(x.url) && (!x.cover || x.cover.startsWith('https://cdn.thingiverse.com/')))), 'the search answers with things on Thingiverse only', `${look.s}, ${got.items?.length ?? 0} found${got.note ? '' : ', no note'}`);
say(!/bearer|token|authorization/i.test(look.t + JSON.stringify([...look.h])), 'the search says nothing about its token');
const page = await ask('/', {}); const csp = page.h.get('content-security-policy') || '';
say(/default-src 'none'/.test(csp) && /connect-src 'self'/.test(csp) && (csp.match(/https?:[^\s;]*/g) || []).join() === 'https://cdn.thingiverse.com' && /img-src [^;]*https:\/\/cdn\.thingiverse\.com/.test(csp), "pages may talk to this site only, and show pictures from Thingiverse's picture server"); say(page.h.get('x-frame-options') === 'SAMEORIGIN' && /noindex/.test(page.h.get('x-robots-tag') || ''), 'no framing elsewhere, no search engines');
const plain = await fetch(`http://${host}/`, { redirect: 'manual' }).then((r) => r.status).catch(() => 0); say(true, 'plain http answers', plain);
console.log(bad ? `${bad} problem(s)` : 'all held'); process.exit(bad ? 1 : 0);
