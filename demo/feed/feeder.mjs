// The program at home. It reads the farm with a key that can only look, keeps what clean.mjs allows, and drops it off
// at the demo's mailbox. It only ever calls out: nothing on the internet can call it, and nothing it receives is acted
// on. It reads two things back: whether anyone is watching, and visitors' suggestions, which it files as plain text.
//   FARM_URL        https://hub.example/apps/farm      FARM_KEY_FILE   a farm key with scope feed (or read)
//   RELAY_URL       https://demo.openprinthq.com       RELAY_KEY_FILE  the mailbox's key
//   PRINTERS        H2D=1,MK4S=2,...  the farm's name for a printer = its number in the demo; no other is ever sent
//   DATA_DIR        /data             PORT  8790, the camera switch, for the home network only
//   SWITCH_HOSTS    names the switch page may be opened by, besides an IP address or localhost
//   JIRA_URL        with JIRA_EMAIL, JIRA_TOKEN_FILE, JIRA_PROJECT and JIRA_PARENT: suggestions are filed there. Without
//                   these they wait here (node feeder.mjs suggestions)
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BUSY, bareJpeg, cleanSpool, cleanStats, cleanStatus } from './clean.mjs';
import { Box } from './box.mjs';
import { file } from './jira.mjs';
import { switchPage } from './switch.mjs';

const E = '/api/engine/api/v1';
export const LOOK_MS = 5000, REST_MS = 10_000, CAM_MS = 10_000, STATS_MS = 300_000, SPOOLS_MS = 60_000;
const SOON_MS = 1500, PATIENCE_MS = 2000, TRIES = 3, STALE_FRAME = 40_000, DAY_MOST = 20_000; // of the 100,000 requests a day the free plan has for the whole account

/** "H2D=1,MK4S=2" as a Map of the farm's name (any case) to the demo's number. */
export function readMap(s) {
  const m = new Map();
  for (const part of String(s || '').split(',')) {
    const i = part.lastIndexOf('='), n = Number(part.slice(i + 1));
    if (i > 0 && Number.isInteger(n) && n > 0 && n < 100) m.set(part.slice(0, i).trim().toLowerCase(), n);
  }
  return m;
}

/** An answer's text, up to a length: the mailbox is on the internet. */
async function limited(r, max) {
  const parts = []; let n = 0;
  for await (const c of r.body || []) { n += c.length; if (n > max) throw new Error('the mailbox answered too much'); parts.push(c); }
  return Buffer.concat(parts).toString('utf8');
}

export class Feeder {
  /** farm(path) -> Response; relay(path, body) -> Response; box: suggestions and the switch; shrink: {frame(buf), picture(buf)} -> Buffer or null */
  constructor({ farm, relay, box, shrink, printers, jira = null, clock = Date.now, log = console.log }) {
    const send = relay;
    relay = (path, body) => { this.count(body?.hide !== undefined); return send(path, body); };
    Object.assign(this, { day: 0, sent: 0, farm, relay, box, shrink, map: printers, jira, filing: 0, clock, log, watched: false, spools: [], spoolsAt: 0, stats: null, statsAt: 0, list: [], listAt: 0, covers: new Map(), frames: new Map(), framesAt: 0, asking: new Set(), misses: new Map(), have: new Set(), turns: 0, hidden: true, trouble: null });
  }
  /** Counts what goes out. At the day's cap only the camera switch still gets through; visitors then see recorded status. */
  count(always) {
    const day = Math.floor(this.clock() / 86400e3);
    if (day !== this.day) { this.day = day; this.sent = 0; }
    if (this.sent >= DAY_MOST && !always) throw new Error("today's cap on uploads is reached; live status is back after midnight UTC");
    this.sent += 1;
  }
  async json(path) { const r = await this.farm(path); if (!r.ok) throw new Error(`the farm answered ${r.status} to ${path.split('?')[0]}`); return r.json(); }

  /** The switch was used: pictures of cameras that are off leave the mailbox now, before and whatever the farm does. */
  async switched() {
    this.turns += 1; this.hidden = false; this.misses.clear();
    for (const n of this.frames.keys()) if (!this.box.camera(n)) this.frames.delete(n);
    await this.hide();
  }
  async hide() {
    const off = [...this.map.values()].filter((n) => !this.box.camera(n));
    const r = await this.relay('/feed/push', { hide: off, cameras: this.box.cameras() });
    if (!r.ok) throw new Error(`the mailbox answered ${r.status}`);
    this.hidden = true;
  }

  /** One round: read, clean, drop off. Answers how long to wait for the next one. */
  async round() {
    const now = this.clock();
    if (!this.hidden) await this.hide();
    if (now - this.listAt > SPOOLS_MS || !this.list.length) {
      const all = await this.json(`${E}/printers/`);       // only id and name are used
      this.list = all.map((p) => ({ id: p.id, n: this.map.get(String(p.name || '').trim().toLowerCase()) })).filter((p) => p.n);
      this.listAt = now;
    }
    const status = {}, busy = new Map();
    await Promise.all(this.list.map(async ({ id, n }) => {
      const s = await this.json(`${E}/printers/${id}/status`).catch(() => null);
      status[n] = cleanStatus(s || { connected: false });
      if (s?.connected && BUSY.test(s.state || '') && status[n].subtask_name) busy.set(n, { id, name: status[n].subtask_name, has: status[n].has_picture });
    }));
    const numberOf = (id) => this.list.find((p) => p.id === Number(id))?.n ?? null;
    if (now - this.spoolsAt > SPOOLS_MS) { this.spools = await this.loaded(numberOf).catch((e) => { this.note(e); return this.spools; }); this.spoolsAt = now; }
    if (now - this.statsAt > STATS_MS) { this.stats = cleanStats(await this.json(`${E}/archives/stats`).catch((e) => { this.note(e); return null; }), numberOf); this.statsAt = now; }

    const pictures = {};
    for (const n of this.covers.keys()) if (!busy.has(n)) { this.covers.delete(n); pictures[`pic/${n}`] = null; }
    for (const [n, b] of busy) await this.cover(n, b, pictures);
    // A new still every CAM_MS, and at once for a camera that has none yet: someone is looking at "Camera starting".
    const starting = () => this.list.map((p) => p.n).filter((n) => status[n]?.connected && this.box.camera(n) && !this.frames.has(n) && (this.misses.get(n) || 0) < TRIES).sort((a, b) => a - b);
    if (this.watched && this.box.cameras()) {
      const due = now - this.framesAt >= CAM_MS, first = starting();
      if (due) this.framesAt = now;
      if (due || first.length) await this.look(due ? null : first);
    }

    // From here to the push nothing waits, so what is off now is what is left out.
    const on = this.box.cameras(), turns = this.turns, going = [];
    for (const [n, f] of this.frames) if (!this.box.camera(n) || this.clock() - f.at > STALE_FRAME) this.frames.delete(n);
    const late = starting();
    for (const n of this.map.values()) { const f = this.frames.get(n); if (!f) pictures[`cam/${n}`] = null; else if (!f.sent) { pictures[`cam/${n}`] = f.bytes.toString('base64'); going.push(f); } }
    const state = { status, spools: this.spools, stats: this.stats, cameras: on, cams: [...this.frames.keys()].sort((a, b) => a - b), starting: late, pics: [...this.covers].filter(([, c]) => c.bytes).map(([n]) => n).sort() };
    const r = await this.relay('/feed/push', { state, pictures });
    if (!r.ok) throw new Error(`the mailbox answered ${r.status}`);
    for (const f of going) f.sent = true;
    if (this.turns !== turns) await this.hide();           // switched while this was on its way: take it down again
    const a = JSON.parse(await limited(r, 20_000));
    const already = this.watched;
    this.watched = a.watched === true; this.have = new Set(Array.isArray(a.have) ? a.have.map(String) : []);
    if (a.held > 0) await this.collect();
    if (this.jira && now - this.filing > 60_000) { this.filing = now; await this.jira(this.box).catch((e) => this.note(e)); }
    this.trouble = null;
    if (!this.watched) return REST_MS;
    if (!already) { this.misses.clear(); return on ? 0 : LOOK_MS; } // someone just came: their first pictures now
    return late.length ? SOON_MS : LOOK_MS;
  }

  async loaded(numberOf) {
    const own = await this.json(`${E}/inventory/assignments`).catch(() => []);
    const rows = own.length ? own : await this.json(`${E}/spoolman/inventory/slot-assignments/all`).catch(() => []);
    const spools = new Map();
    if (rows.length && !rows.some((a) => a.spool)) for (const s of await this.json(`${E}/spoolman/inventory/spools`).catch(() => [])) spools.set(s.id, s);
    return rows.map((a) => { const n = numberOf(a.printer_id); return n ? cleanSpool(a, a.spool || spools.get(a.spoolman_spool_id), n) : null; }).filter(Boolean).slice(0, 80);
  }

  /** One still from each printer's own camera, or from those named. Some take 5 seconds to answer: after PATIENCE_MS the
   *  round goes on with the ones that are here, and a late one goes out with the next round. */
  async look(only) {
    const { streams } = await this.json('/api/cameras').catch((e) => { this.note(e); return {}; });
    if (!streams) return;
    const all = this.list.filter(({ n }) => !only || only.includes(n)).map(async ({ id, n }) => {
      if (!this.box.camera(n)) { this.frames.delete(n); return; }
      if (this.asking.has(n)) return;
      const c = streams.find((s) => s.printer_id === id && s.enabled && s.kind === 'builtin'); // never a camera added by hand, which may look at the room
      if (!c) { this.misses.set(n, TRIES); return; }
      const turns = this.turns;
      this.asking.add(n);
      try {
        const r = await this.farm(`/api/cameras/frame.jpeg?src=${encodeURIComponent(c.stream_name)}`).catch(() => null);
        const bytes = r?.ok ? bareJpeg(await this.shrink.frame(Buffer.from(await r.arrayBuffer())).catch(() => null) || Buffer.alloc(0)) : null;
        if (!bytes) this.misses.set(n, (this.misses.get(n) || 0) + 1);
        else if (this.box.camera(n) && this.turns === turns) { this.frames.set(n, { at: this.clock(), bytes }); this.misses.delete(n); }
      } catch (e) { this.note(e); this.misses.set(n, (this.misses.get(n) || 0) + 1); } finally { this.asking.delete(n); }
    });
    let t; await Promise.race([Promise.all(all), new Promise((ok) => { t = setTimeout(ok, PATIENCE_MS); })]); clearTimeout(t);
  }

  /** The current print's picture: fetched once for each print, sent when the mailbox does not have it. */
  async cover(n, { id, name, has }, pictures) {
    let c = this.covers.get(n);
    if (!c || c.name !== name) { c = { name, bytes: null, tries: 0, at: 0 }; this.covers.set(n, c); this.have.delete(`pic/${n}`); pictures[`pic/${n}`] = null; }
    if (!c.bytes && has && c.tries < 5 && this.clock() - c.at > 60_000) {
      c.tries += 1; c.at = this.clock();
      const r = await this.farm(`${E}/printers/${id}/cover`).catch(() => null);
      c.bytes = r?.ok ? await this.shrink.picture(Buffer.from(await r.arrayBuffer())).catch(() => null) : null;
    }
    if (c.bytes && !this.have.has(`pic/${n}`)) pictures[`pic/${n}`] = c.bytes.toString('base64');
  }

  /** Suggestions: written to disk here first, only then deleted there. */
  async collect() {
    const r = await this.relay('/feed/held', {});
    if (!r.ok) throw new Error(`the mailbox answered ${r.status}`);
    const all = JSON.parse(await limited(r, 1_000_000)).suggestions, got = Array.isArray(all) ? all.slice(0, 50) : [], ids = got.filter((s) => this.box.keep(s)).map((s) => s.id);
    if (ids.length) { await this.relay('/feed/picked-up', { ids }); this.log(`${ids.length} suggestion(s) picked up`); }
  }

  note(e) { const m = String(e?.message || e).slice(0, 200); if (m !== this.trouble) this.log(m); this.trouble = m; }

  async run(signal) {
    while (!signal?.aborted) {
      let wait = REST_MS;
      try { wait = await this.round(); } catch (e) { this.note(e); }
      await new Promise((ok) => { const t = setTimeout(ok, wait); this.wake = () => { clearTimeout(t); ok(); }; signal?.addEventListener('abort', this.wake, { once: true }); });
    }
  }
}

function jiraFrom(env, token) {
  const base = env.JIRA_URL.replace(/\/$/, ''), authorization = 'Basic ' + Buffer.from(`${env.JIRA_EMAIL}:${token}`).toString('base64');
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { authorization, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15_000) });
  return (box) => file(box, post, { project: env.JIRA_PROJECT || 'OPHQ', parent: env.JIRA_PARENT });
}

/** Shrunk and drawn again from its pixels, so nothing but the picture is left. 720 wide on purpose: the makers' small
 *  code stickers inside a printer can no longer be read from it. */
export async function shrinker() {
  const sharp = (await import('sharp')).default;
  return {
    frame: (b) => sharp(b).rotate().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer(),
    picture: (b) => sharp(b).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env, secret = (f) => readFileSync(f, 'utf8').trim(), box = new Box(env.DATA_DIR || '/data');
  const [cmd, id, key] = process.argv.slice(2);
  if (cmd === 'suggestions') { console.log(JSON.stringify(box.waiting(), null, 1)); process.exit(0); }
  if (cmd === 'filed') { const ok = box.filed(id, key); console.log(ok ? `filed as ${key}` : 'no such suggestion'); process.exit(ok ? 0 : 1); }
  const farmKey = secret(env.FARM_KEY_FILE), relayKey = secret(env.RELAY_KEY_FILE), farmUrl = env.FARM_URL.replace(/\/$/, ''), relayUrl = env.RELAY_URL.replace(/\/$/, '');
  if (relayKey.length < 32) throw new Error('the mailbox key is too short');
  const f = new Feeder({
    farm: (path) => fetch(farmUrl + path, { headers: { authorization: `Bearer ${farmKey}` }, redirect: 'error', signal: AbortSignal.timeout(path.includes('/cover') ? 60_000 : 12_000) }),
    relay: (path, body) => fetch(relayUrl + path, { method: 'POST', headers: { authorization: `Bearer ${relayKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20_000) }),
    box, shrink: await shrinker(), printers: readMap(env.PRINTERS),
    jira: env.JIRA_URL && env.JIRA_TOKEN_FILE ? jiraFrom(env, secret(env.JIRA_TOKEN_FILE)) : null
  });
  f.hidden = false;                                        // first of all, the mailbox gets to know how the switch stands
  switchPage(f, box, (env.SWITCH_HOSTS || '').split(',')).listen(Number(env.PORT || 8790), () => console.log('The camera switch is up.'));
  const stop = new AbortController();
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { stop.abort(); process.exit(0); });
  await f.run(stop.signal);
}
