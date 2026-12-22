// The demo's only moving part on the internet: a mailbox. The program at home drops off the printers' status and still
// pictures, visitors look at the latest one, visitors drop off suggestions, and the program at home picks those up.
// It never calls anything, home least of all. Status and pictures live in memory only; suggestions are stored until
// they are picked up, then deleted. Runs in a Cloudflare Durable Object (worker.mjs) and in serve.mjs.
// SPDX-License-Identifier: AGPL-3.0-or-later
const STALE_MS = 90_000, PICTURE_MS = 45_000, WATCHED_MS = 60_000;
const MAX_PUSH = 6_000_000, MAX_PICTURE = 700_000, MAX_HELD = 300, PER_DAY = 200, PER_HOUR_EACH = 5;
const KINDS = ['suggestion', 'question', 'problem'];
const out = (d, status = 200, headers = {}) => new Response(d === null ? null : JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

/** Same length of work whether or not the key matches. */
async function sameKey(given, want) {
  if (!want || want.length < 32 || typeof given !== 'string') return false;
  const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = [await h(given), await h(want)];
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
/** What was sent, or null when it is longer than max: it stops reading there. */
async function read(req, max) {
  if (Number(req.headers.get('content-length') || 0) > max) return null;
  if (!req.body) return '';
  const parts = [], from = req.body.getReader();
  for (let n = 0; ;) {
    const { done, value } = await from.read();
    if (done) break;
    n += value.length;
    if (n > max) { await from.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0;
  for (const p of parts) { all.set(p, i); i += p.length; }
  return new TextDecoder().decode(all);
}
/** Who a sender counts as: an IPv4 address, or the /64 an IPv6 address is in, since one home has all of that. */
export function sender(ip) {
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.toLowerCase().split('%')[0].split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : [];
  if (/\./.test(ip)) return ip.split(':').pop();
  const all = b === undefined ? l : [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r];
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}
const base64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const hostOf = (v) => { try { return new URL(v).host; } catch { return null; } };
const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP');
/** One line or several of plain text: no control characters, no invisible or direction-changing ones, trimmed. */
export const plain = (v, max) => (typeof v === 'string' ? v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (c) => (c === '\n' ? c : ' ')).trim().slice(0, max) : '');

/** A suggestion as it is kept, or why it is not: {ok: {...}} | {error} | {drop: true} (a robot; it is told all is well). */
export function checkSuggestion(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'That could not be read.' };
  if (b.website) return { drop: true };
  if (!(Number(b.took) >= 2500)) return { error: 'That was very quick. Please try once more.' };
  const text = plain(b.text, 2000), email = plain(b.email || '', 200).toLowerCase();
  if (text.length < 5) return { error: 'Please write a little more.' };
  if (!KINDS.includes(b.kind)) return { error: 'Please choose what it is.' };
  if (email && !/^[^\s@<>"'()[\]\\,;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) return { error: 'That email address does not look right.' };
  if (b.kind === 'question' && !email) return { error: 'Please give an email address for the answer.' };
  const page = typeof b.page === 'string' && /^\/[\w\-./]{0,120}$/.test(b.page) ? b.page : '/';
  return { ok: { kind: b.kind, text, email: email || null, page } };
}

export class Relay {
  /** store: {list(), put(id, value), delete(id)}, kept over restarts. key: the home program's. */
  constructor(store, key, clock = Date.now) { Object.assign(this, { store, key, clock, state: null, at: 0, pictures: new Map(), watchedAt: 0, senders: new Map(), hour: 0, day: 0, today: 0, count: null }); }
  /** How many suggestions wait. Counted once and then kept in step. */
  async held() { this.count ??= (await this.store.list()).length; return this.count; }

  async handle(req, ip = '') {
    const url = new URL(req.url), path = url.pathname, now = this.clock();
    if (req.method === 'GET' && path === '/feed/state') {
      this.watchedAt = now;
      if (!this.state || now - this.at > STALE_MS) { this.state = null; this.pictures.clear(); return out(null, 204); }
      return out({ age: now - this.at, state: this.state });
    }
    const pic = req.method === 'GET' && path.match(/^\/feed\/((?:cam|pic)\/\d{1,2})\.jpg$/);
    if (pic) {
      this.watchedAt = now;
      const p = this.pictures.get(pic[1]);
      // A camera picture is never old. A print's picture lasts as long as its print, and goes with the status.
      if (!p || (pic[1].startsWith('cam/') ? now - p.at > PICTURE_MS : now - this.at > STALE_MS)) { this.pictures.delete(pic[1]); return out({ error: 'no picture' }, 404); }
      return new Response(p.bytes, { headers: { 'content-type': p.bytes[0] === 0xff ? 'image/jpeg' : 'image/webp', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } });
    }
    if (req.method === 'GET' && path === '/feed/cams') { // several stills in one answer: visitors' requests are counted by the day
      this.watchedAt = now;
      const got = {};
      for (const n of (url.searchParams.get('n') || '').split(',').slice(0, 12)) { const p = /^\d{1,2}$/.test(n) && this.pictures.get(`cam/${n}`); if (p && now - p.at <= PICTURE_MS) got[n] = base64(p.bytes); }
      return out(got);
    }
    if (req.method === 'POST' && path === '/feed/suggest') return this.suggest(req, ip, now);

    // From here on: the program at home, with its key.
    if (!/^\/feed\/(push|held|picked-up)$/.test(path) || req.method !== 'POST') return out({ error: 'not found' }, 404);
    if (!await sameKey((req.headers.get('authorization') || '').replace(/^Bearer /, ''), this.key)) return out({ error: 'no' }, 401);
    if (path === '/feed/held') return out({ suggestions: (await this.store.list()).slice(0, 50) });
    const text = await read(req, MAX_PUSH);
    if (text === null) return out({ error: 'too big' }, 413);
    let b; try { b = JSON.parse(text); } catch { return out({ error: 'not JSON' }, 400); }
    if (path === '/feed/picked-up') { for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 50)) await this.store.delete(String(id)); this.count = null; return out({ ok: true }); }
    if (b.hide) {                                          // the camera switch at home: these pictures go now, whatever else is late
      const gone = (Array.isArray(b.hide) ? b.hide : []).map(Number);
      for (const n of gone) this.pictures.delete(`cam/${n}`);
      if (this.state) this.state = { ...this.state, cams: (this.state.cams || []).filter((n) => !gone.includes(n)), starting: b.cameras === true ? (this.state.starting || []).filter((n) => !gone.includes(n)) : [], cameras: b.cameras === true };
      return out({ ok: true });
    }
    this.state = b.state && typeof b.state === 'object' ? b.state : null; this.at = now;
    if (!this.state?.cameras) for (const k of this.pictures.keys()) if (k.startsWith('cam/')) this.pictures.delete(k);
    for (const [k, v] of Object.entries(b.pictures || {})) {
      if (!/^(cam|pic)\/\d{1,2}$/.test(k) || (k.startsWith('cam/') && !this.state?.cameras)) continue;
      if (v === null) { this.pictures.delete(k); continue; }
      let bytes; try { bytes = Uint8Array.from(atob(String(v)), (c) => c.charCodeAt(0)); } catch { continue; }
      if (bytes.length <= MAX_PICTURE && isPicture(bytes)) this.pictures.set(k, { at: now, bytes });
    }
    return out({ ok: true, watched: now - this.watchedAt < WATCHED_MS, have: [...this.pictures.keys()].filter((k) => k.startsWith('pic/')), held: await this.held() });
  }

  async suggest(req, ip, now) {
    if (!/^application\/json\b/.test(req.headers.get('content-type') || '')) return out({ error: 'That could not be read.' }, 415);
    const from = req.headers.get('origin');
    if (!from || hostOf(from) !== (req.headers.get('x-demo-host') || new URL(req.url).host)) return out({ error: 'Please use the form in the demo.' }, 403);
    const hour = Math.floor(now / 3600e3), day = Math.floor(now / 86400e3);
    if (hour !== this.hour) { this.hour = hour; this.senders.clear(); }
    if (day !== this.day) { this.day = day; this.today = 0; }
    const who = sender(ip), n = (this.senders.get(who) || 0) + 1;
    if (this.senders.size < 5000 || this.senders.has(who)) this.senders.set(who, n);
    if (n > PER_HOUR_EACH) return out({ error: 'That is a lot of suggestions at once. Please try again in an hour.' }, 429);
    const text = await read(req, 12_000);
    let b = null; try { b = JSON.parse(text); } catch { /* below */ }
    const r = checkSuggestion(b);
    if (r.error) return out({ error: r.error }, 400);
    if (r.drop) return out({ ok: true });
    if (this.today >= PER_DAY || await this.held() >= MAX_HELD) return out({ error: 'The box is full for today. Please try again tomorrow.' }, 503);
    this.today += 1;
    const id = crypto.randomUUID();
    await this.store.put(id, { id, at: new Date(now).toISOString(), ...r.ok }); this.count = null;
    return out({ ok: true });
  }
}
