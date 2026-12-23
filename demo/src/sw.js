// The demo's service worker: every address the hub and the farm would answer is answered here, in the visitor's own
// browser, from files of the demo. The only addresses it ever asks are this site's own: its files and the live feed
// (/feed/). Changes are kept in this browser until the next reset. SPDX-License-Identifier: AGPL-3.0-or-later
import { cameraKind, cameraSign, createSim, epochOf } from './sim.js';

const BUILD = '__BUILD__', STORE = 'demo-changes';
const MINE = /^\/(apps\/farm\/)?(api|media|public|hooks|auth|account|oauth|\.well-known|healthz|pair|get-app|theme-api)(\/|$)/;
let sim = null, loading = null, feed = null, asking = null;
const pictures = new Map(); // key -> {at, blob}: the last camera or print picture, in memory only

self.addEventListener('install', (e) => { e.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('message', (e) => { if (e.data === 'demo-reset') e.waitUntil(caches.delete(STORE).then(() => { sim = null; loading = null; })); });

async function ready() {
  if (sim) return sim;
  loading ||= (async () => {
    const r = await fetch(`/demo/data-${BUILD}.json`);
    if (!r.ok) throw new Error('the demo data did not load');
    const s = createSim(await r.json());
    const saved = await caches.open(STORE).then((c) => c.match('/demo/changes')).then((x) => x?.json()).catch(() => null);
    s.restore(saved, Date.now());
    sim = s;
    return s;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}
const save = () => caches.open(STORE).then((c) => c.put('/demo/changes', new Response(JSON.stringify({ epoch: epochOf(Date.now()), ops: sim.ops })))).catch(() => {});

/** The live status, asked for at most every 8 seconds (or `age`) and only while a page wants it. */
async function live(age = 8000) {
  const now = Date.now();
  if (feed && now - feed.asked < age) return feed;
  asking ||= (async () => {
    const f = { asked: now, at: 0, state: null };
    try {
      const r = await fetch('/feed/state', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (r.status === 200) { const d = await r.json(); f.state = d.state; f.at = now - (d.age || 0); }
    } catch { /* no feed: the recording stands in */ }
    if (!f.state && feed?.state && now - feed.at < 45_000) { f.state = feed.state; f.at = feed.at; }
    feed = f; turned();
  })().finally(() => { asking = null; });
  await asking;
  return feed;
}
async function picture(kind, n) {
  const key = `${kind}/${n}`, now = Date.now(), have = pictures.get(key);
  if (have && now - have.at < 9000) return have.blob;
  if (kind === 'cam') return still(n);
  try {
    const r = await fetch(`/feed/${key}.jpg`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (r.ok) { const blob = await r.blob(); pictures.set(key, { at: now, blob }); return blob; }
  } catch { /* none */ }
  pictures.delete(key);
  return null;
}
/** What pages were last shown for each camera: 'on', 'starting' or 'off'. When that changes they are told, and boot.js
 *  loads those pictures again: the farm's pages ask for a new one only once a minute. */
const shown = new Map(); let waiting = false;
function turned() {
  const now = [...shown].filter(([n, kind]) => cameraKind(feed.state, n) !== kind).map(([n]) => n);
  if (!now.length) return;
  for (const n of now) { shown.set(n, cameraKind(feed.state, n)); if (shown.get(n) !== 'on') pictures.delete(`cam/${n}`); }
  self.clients.matchAll().then((all) => { for (const c of all) c.postMessage({ demoCameras: now }); });
}
/** While a camera is starting, look every 3 seconds, for up to a minute and a half and only for a page someone can see. */
async function wait() {
  if (waiting) return;
  waiting = true;
  try {
    for (let i = 0; i < 30 && [...shown.values()].includes('starting'); i++) {
      await new Promise((ok) => setTimeout(ok, 3000));
      if ((await self.clients.matchAll()).some((c) => c.visibilityState === 'visible')) await live(2500);
    }
  } finally { waiting = false; }
}

/** Camera stills asked for at the same moment, and those looked at just before, come in one request. */
const wanted = new Map(); let together = null;
async function still(n) {
  wanted.set(n, Date.now());
  together ||= new Promise((ok) => setTimeout(ok, 60)).then(async () => {
    const now = Date.now(); for (const [k, at] of wanted) if (now - at > 15_000) wanted.delete(k);
    const ask = [...wanted.keys()].sort((a, b) => a - b); together = null;
    const r = await fetch(`/feed/cams?n=${ask}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then((x) => (x.ok ? x.json() : {})).catch(() => ({}));
    for (const k of ask) if (typeof r[k] === 'string') pictures.set(`cam/${k}`, { at: now, blob: new Blob([Uint8Array.from(atob(r[k]), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }) }); else pictures.delete(`cam/${k}`);
  });
  await together;
  return pictures.get(`cam/${n}`)?.blob || null;
}

const WANTS_FEED = /\/(status|cover|snapshot|frame\.jpeg|cameras|stats|queue\/?|spools|assignments|loaded|farm|jobs|timeline|printers)$|capability|\/mobile\/v1\/printers/;

async function answer(req, e) {
  const url = new URL(req.url), s = await ready();
  const method = req.method, body = method === 'GET' || method === 'HEAD' ? null : await small(req);
  if (method === 'GET' && /^\/auth\//.test(url.pathname)) return Response.redirect('/', 302);
  // Find models, Thingiverse: a real search, made by the demo's own Worker (relay/find.mjs). When it can't, examples.
  const looked = method === 'GET' && url.pathname === '/api/sources/search' && url.searchParams.get('platform') === 'thingiverse' ? await find(url.searchParams) : null;
  if (looked?.items) return new Response(JSON.stringify(looked), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const before = s.ops.length, f = WANTS_FEED.test(url.pathname) ? await live() : feed;
  let r = s.handle({ method, url: url.pathname + url.search, body }, { now: Date.now(), feed: f });
  if (s.ops.length !== before) save();
  if (looked?.note) r = { ...r, body: JSON.stringify({ ...JSON.parse(r.body), note: `${looked.note} These are example models.` }) };
  if (r.blob) {
    // A video is asked for in pieces, and Safari plays nothing else: the piece is cut here, whatever the server does.
    const x = await fetch(`/demo/files/${r.blob}`), range = x.ok && /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || '');
    if (range) {
      const all = await x.blob(), from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : Infinity, all.size - 1);
      if (from >= all.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${all.size}` } });
      return new Response(all.slice(from, to + 1), { status: 206, headers: { ...r.headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${all.size}`, 'content-length': String(to - from + 1) } });
    }
    return new Response(x.body, { status: x.ok ? r.status : 404, headers: r.headers }); }
  if (r.feed) {
    const b = await picture(r.feed, r.n);
    if (b && r.feed === 'cam' && !shown.has(r.n)) shown.set(r.n, 'on');
    if (b) return new Response(b, { headers: { ...r.headers, 'content-type': b.type || 'image/jpeg' } });
    if (r.feed !== 'cam') return new Response(null, { status: 404 });
    // Said to be there, but it is not: switched off a moment ago, or late.
    r = cameraSign(cameraKind((await live(1000)).state, r.n), r.n);
  }
  if (r.sign) {
    if (r.sign !== 'off') { shown.set(r.n, 'starting'); e.waitUntil(wait()); } else if (!shown.has(r.n)) shown.set(r.n, 'off');
  }
  return new Response(r.body, { status: r.status, headers: { 'cache-control': 'no-store', ...r.headers } });
}
/** Asks the Worker for a search: {items, ...}, or {note} with why there is none. */
async function find(q) {
  const ask = new URLSearchParams(); for (const k of ['q', 'sort', 'licenses', 'offset']) if (q.get(k)) ask.set(k, q.get(k));
  try { const r = await fetch(`/find/thingiverse?${ask}`, { signal: AbortSignal.timeout(15000) }); return await r.json(); } catch { return null; }
}
/** What a page sends, when it is a short piece of JSON. Files are never read. */
async function small(req) {
  if (!/json/.test(req.headers.get('content-type') || '')) return null;
  const t = await req.text().catch(() => '');
  return t.length < 20000 ? t : null;
}

/** One of the two pages. Asked for by its folder: Cloudflare sends index.html on to the folder, and a browser refuses a
 *  page that was sent on. */
async function page(path) {
  const r = await fetch(path);
  return r.redirected ? new Response(r.body, { status: r.status, headers: r.headers }) : r;
}

/** A script or style. Right after an update Cloudflare may not have it everywhere yet and answers with the page instead: ask again. */
async function file(req) {
  let r = await fetch(req);
  for (let i = 1; i <= 5 && /html/.test(r.headers.get('content-type') || ''); i++) { await new Promise((ok) => setTimeout(ok, 500 * i)); r = await fetch(req.url, { cache: 'reload' }); }
  return /html/.test(r.headers.get('content-type') || '') ? new Response('Not here yet.', { status: 404 }) : r;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;         // the page's own security policy decides (it allows none)
  if (MINE.test(url.pathname)) {
    e.respondWith(answer(e.request, e).catch(() => new Response(JSON.stringify({ detail: 'The demo is still starting. Try again in a moment.' }), { status: 503, headers: { 'content-type': 'application/json' } })));
    return;
  }
  if (/^\/(apps\/(farm|laser)\/)?(_app|demo|lib|formats|vendor)\/.*\.(js|css)$/.test(url.pathname)) { e.respondWith(file(e.request)); return; }
  if (e.request.mode === 'navigate') {                      // a page's address: the hub's or the farm's one page
    if (/^\/apps\/laser(\/|$)/.test(url.pathname)) { e.respondWith(page('/apps/laser/')); return; }
    if (/^\/apps\/(?!farm(\/|$))/.test(url.pathname)) { e.respondWith(Response.redirect('/', 302)); return; }
    if (!/\.\w{2,5}$/.test(url.pathname)) e.respondWith(page(/^\/apps\/farm(\/|$)/.test(url.pathname) ? '/apps/farm/' : '/'));
  }
});
