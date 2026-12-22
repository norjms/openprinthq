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
const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP');
/** One line or several of plain text: no control characters, no invisible or direction-changing ones, trimmed. */
export const plain = (v, max) => (typeof v === 'string' ? v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/g, ' ').trim().slice(0, max) : '');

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
  constructor(store, key, clock = Date.now) { Object.assign(this, { store, key, clock, state: null, at: 0, pictures: new Map(), watchedAt: 0, senders: new Map(), hour: 0, day: 0, today: 0 }); }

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
    if (req.method === 'POST' && path === '/feed/suggest') return this.suggest(req, ip, now);

    // From here on: the program at home, with its key.
    if (!/^\/feed\/(push|held|picked-up)$/.test(path) || req.method !== 'POST') return out({ error: 'not found' }, 404);
    if (!await sameKey((req.headers.get('authorization') || '').replace(/^Bearer /, ''), this.key)) return out({ error: 'no' }, 401);
    if (path === '/feed/held') return out({ suggestions: (await this.store.list()).slice(0, 50) });
    const text = await req.text();
    if (text.length > MAX_PUSH) return out({ error: 'too big' }, 413);
    let b; try { b = JSON.parse(text); } catch { return out({ error: 'not JSON' }, 400); }
    if (path === '/feed/picked-up') { for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 50)) await this.store.delete(String(id)); return out({ ok: true }); }
    this.state = b.state && typeof b.state === 'object' ? b.state : null; this.at = now;
    if (!this.state?.cameras) for (const k of this.pictures.keys()) if (k.startsWith('cam/')) this.pictures.delete(k);
    for (const [k, v] of Object.entries(b.pictures || {})) {
      if (!/^(cam|pic)\/\d{1,2}$/.test(k) || (k.startsWith('cam/') && !this.state?.cameras)) continue;
      if (v === null) { this.pictures.delete(k); continue; }
      let bytes; try { bytes = Uint8Array.from(atob(String(v)), (c) => c.charCodeAt(0)); } catch { continue; }
      if (bytes.length <= MAX_PICTURE && isPicture(bytes)) this.pictures.set(k, { at: now, bytes });
    }
    return out({ ok: true, watched: now - this.watchedAt < WATCHED_MS, have: [...this.pictures.keys()].filter((k) => k.startsWith('pic/')), held: (await this.store.list()).length });
  }

  async suggest(req, ip, now) {
    if (!/^application\/json\b/.test(req.headers.get('content-type') || '')) return out({ error: 'That could not be read.' }, 415);
    const from = req.headers.get('origin');
    if (!from || new URL(from).host !== (req.headers.get('x-demo-host') || new URL(req.url).host)) return out({ error: 'Please use the form in the demo.' }, 403);
    const hour = Math.floor(now / 3600e3), day = Math.floor(now / 86400e3);
    if (hour !== this.hour) { this.hour = hour; this.senders.clear(); }
    if (day !== this.day) { this.day = day; this.today = 0; }
    const n = (this.senders.get(ip) || 0) + 1;
    if (this.senders.size < 5000) this.senders.set(ip, n);
    if (n > PER_HOUR_EACH) return out({ error: 'That is a lot of suggestions at once. Please try again in an hour.' }, 429);
    const text = await req.text();
    let b = null; try { b = text.length < 12000 ? JSON.parse(text) : null; } catch { /* below */ }
    const r = checkSuggestion(b);
    if (r.error) return out({ error: r.error }, 400);
    if (r.drop) return out({ ok: true });
    if (this.today >= PER_DAY || (await this.store.list()).length >= MAX_HELD) return out({ error: 'The box is full for today. Please try again tomorrow.' }, 503);
    this.today += 1;
    const id = crypto.randomUUID();
    await this.store.put(id, { id, at: new Date(now).toISOString(), ...r.ok });
    return out({ ok: true });
  }
}
