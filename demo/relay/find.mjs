// Find models on the demo, for real: searches Thingiverse through its official API (thingiverse.com/developers).
// It takes a few known words from a visitor and never an address, asks api.thingiverse.com and nothing else, and only
// looks: no account, no files, no import. Its App Token is a Worker secret; it is in no answer, log or file.
// Thingiverse's API terms ask for its results to stand apart, named as Thingiverse's, and not to be kept: answers are
// held in memory for ten minutes. The other model sites' terms don't allow this, so the demo shows examples there.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { plain, sender } from './relay.mjs';

const API = 'https://api.thingiverse.com', PER = 20, KEEP_MS = 600_000, LICENSE_MS = 3_600_000;
const EACH_HOUR = 40, FIVE_MINUTES = 8, PER_DAY = 1200, PAGES = 10;     // Thingiverse allows 300 requests in 5 minutes; a search takes up to 21
const SORT = { relevance: 'relevant', downloads: 'popular', prints: 'makes', likes: 'popular', newest: 'newest' };
/** The hub's codes (backend/app/services/licensing.py) for what Thingiverse offers: [label, prints may be sold]. */
const LICENSES = { CC0: ['Public Domain (CC0)', true], BY: ['CC BY 4.0', true], 'BY-SA': ['CC BY-SA 4.0', true], 'BY-ND': ['CC BY-ND 4.0', true], 'BY-NC': ['CC BY-NC 4.0', false], 'BY-NC-SA': ['CC BY-NC-SA 4.0', false], 'BY-NC-ND': ['CC BY-NC-ND 4.0', false],
  GPL: ['GNU GPL', true], LGPL: ['GNU LGPL', true], BSD: ['BSD License', true], ARR: ['All rights reserved', false], UNKNOWN: ['Unknown / not recorded', false] };
export function licenseCode(text) {
  const t = String(text || '').toUpperCase();
  if (/PUBLIC DOMAIN|CC0/.test(t)) return 'CC0';
  if (/LGPL|LESSER/.test(t)) return 'LGPL';
  if (/GPL|GENERAL PUBLIC/.test(t)) return 'GPL';
  if (/^BSD/.test(t)) return 'BSD';
  if (/ALL RIGHTS/.test(t)) return 'ARR';
  if (!/ATTRIBUTION/.test(t)) return 'UNKNOWN';
  const code = 'BY' + (/NON-?COMMERCIAL/.test(t) ? '-NC' : '') + (/SHARE ?ALIKE/.test(t) ? '-SA' : '') + (/NO DERIV/.test(t) ? '-ND' : '');
  return LICENSES[code] ? code : 'UNKNOWN';
}
const out = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const count = (v) => (Number.isFinite(v) ? v : null);
/** A picture's address, when it is on Thingiverse's own picture server. */
const picture = (v) => { try { const u = new URL(v); return u.protocol === 'https:' && u.hostname === 'cdn.thingiverse.com' && !u.port && !u.username ? u.href : null; } catch { return null; } };

export class Finder {
  /** token: the App Token. days: {get(), put(value)}, today's count, kept over restarts. ask: fetch. */
  constructor(token, { days = null, ask = (...a) => fetch(...a), clock = Date.now } = {}) { Object.assign(this, { token, days, ask, clock, kept: new Map(), licenses: new Map(), visitors: new Map(), hour: 0, recent: [], today: null, restUntil: 0 }); }

  async api(path) {
    const r = await this.ask(API + path, { headers: { authorization: `Bearer ${this.token}`, accept: 'application/json', 'user-agent': 'OpenPrintHQ-demo (+https://demo.openprinthq.com)' }, redirect: 'manual', signal: AbortSignal.timeout(9000) });
    if (!r.ok) { if (r.status === 429 || r.status === 403) this.restUntil = this.clock() + 300_000; throw new Error(String(r.status)); }
    return r.json();
  }
  async handle(req, ip = '') {
    const url = new URL(req.url), q = url.searchParams, now = this.clock();
    if (req.method !== 'GET' || url.pathname !== '/find/thingiverse') return out({ error: 'not found' }, 404);
    if (!['same-origin', null].includes(req.headers.get('sec-fetch-site'))) return out({ error: 'Please use the demo.' }, 403);
    const words = plain(q.get('q') || '', 80).replace(/[^\p{L}\p{N} '-]/gu, ' ').replace(/\s+/g, ' ').trim(), sort = SORT[q.get('sort')] || SORT.downloads, lic = q.get('licenses') || 'sellable';
    if (!['sellable', 'personal', 'any'].includes(lic) && !LICENSES[lic]) return out({ error: 'unknown license' }, 400);
    if (!this.token) return out({ note: 'The search of Thingiverse is off right now.' }, 503);
    const page = Math.floor(Math.max(0, Number(q.get('offset')) || 0) / PER) + 1;
    if (page > PAGES) return out({ total: null, offset: (page - 1) * PER, next_offset: page * PER, items: [], note: NOTE });

    const hour = Math.floor(now / 3600e3), who = sender(ip);
    if (hour !== this.hour) { this.hour = hour; this.visitors.clear(); }
    const n = (this.visitors.get(who) || 0) + 1; if (this.visitors.size < 5000 || this.visitors.has(who)) this.visitors.set(who, n);
    if (n > EACH_HOUR) return out({ note: 'That is a lot of searches in one hour. Please try again later.' }, 429);

    const key = JSON.stringify([words.toLowerCase(), sort, page]);
    for (const [k, v] of this.kept) if (now - v.at > KEEP_MS) this.kept.delete(k);
    let have = this.kept.get(key);
    if (!have) {
      const wait = await this.busy(now); if (wait) return out({ note: wait }, 429);
      try { have = { at: now, ...await this.look(words, sort, page, now) }; } catch (e) { return out({ note: 'Thingiverse is not answering right now.', why: String(e?.message || e).slice(0, 80) }, 502); }
      if (this.kept.size > 300) this.kept.delete(this.kept.keys().next().value);
      this.kept.set(key, have);
    }
    const fits = (x) => (lic === 'any' ? true : lic === 'sellable' ? x.sellable : lic === 'personal' ? !x.sellable : x.license === lic);
    return out({ total: have.total, offset: (page - 1) * PER, next_offset: have.last ? have.total ?? page * PER : page * PER, items: have.items.filter(fits), note: NOTE });
  }
  /** Why a new search has to wait, or null. */
  async busy(now) {
    if (now < this.restUntil) return 'Thingiverse asked for a pause. Please try again in a few minutes.';
    this.recent = this.recent.filter((t) => now - t < 300_000);
    if (this.recent.length >= FIVE_MINUTES) return 'Many people are searching right now. Please try again in a few minutes.';
    this.recent.push(now);
    const day = Math.floor(now / 86400e3);
    this.today ??= await this.days?.get() || null;
    if (this.today?.day !== day) this.today = { day, n: 0 };
    if (this.today.n >= PER_DAY) return 'The searches for today are used up. They come back tomorrow.';
    this.today.n += 1; await this.days?.put(this.today);
    return null;
  }
  async look(words, sort, page, now) {
    const d = await this.api(`/search/${encodeURIComponent(words || 'popular')}?type=things&per_page=${PER}&page=${page}&sort=${sort}`);
    const hits = (Array.isArray(d) ? d : d?.hits || []).filter((h) => Number.isInteger(h?.id) && h.name).slice(0, PER), items = [];
    for (const [k, v] of this.licenses) if (now - v.at > LICENSE_MS) this.licenses.delete(k);
    for (let i = 0; i < hits.length; i += 5) items.push(...await Promise.all(hits.slice(i, i + 5).map((h) => this.item(h, now)))); // the search doesn't say the license, so each one is looked up
    return { total: count(d?.total), last: hits.length < PER, items: items.filter(Boolean) };
  }
  async item(h, now) {
    let more = this.licenses.get(h.id);
    if (!more) { const t = await this.api(`/things/${h.id}`).catch(() => null); more = { at: now, code: licenseCode(t?.license), adult: !!(t?.is_nsfw || t?.nsfw) }; if (t) this.licenses.set(h.id, more); }
    if (more.adult || h.is_nsfw || h.nsfw || h.is_private) return null;
    const [license_label, sellable] = LICENSES[more.code];
    return { id: String(h.id), platform: 'thingiverse', url: `https://www.thingiverse.com/thing:${h.id}`, title: plain(h.name, 200), creator: plain(h.creator?.name || '', 100), cover: picture(h.preview_image) || picture(h.thumbnail), license: more.code, license_label, sellable,
      downloads: count(h.download_count), likes: count(h.like_count), prints: count(h.make_count), needs_parts: false, imported_model_id: null, ip_flags: [] };
  }
}
const NOTE = 'These results come from Thingiverse, live. Each design belongs to its creator: open it on Thingiverse to see it and its license.';
