// OpenPrintHQ Farm control-plane - the Filaments page's routes, and the work behind it
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// filaments.js says what a filament becomes; here it is kept (farm_filaments), served to the page and the slicer, and
// brought to the Bambu account: right after a change, and every ten minutes for what failed or for a kind of printer
// that came since. Reading needs a person of the farm, changing needs control (rights.js).
import { FIELDS, GROUPS, TYPES, FIELD } from './filament-fields.js';
import {
  VENDOR, checkFilament, fullName, filamentId, basesOf, defaultBase, fits, presetParts, orcaProfiles, orcaVendor, cloudPreset, knownId, syncOne, withIncludes, isHighFlow,
  slotFilaments, slotList, settle
} from './filaments.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// OrcaSlicer's own filament ids, and the ones Bambu Lab's printers know the same filaments by (OrcaSlicer's
// resources/printers/bambu_filament_ids.json). An id that isn't in it goes to the printer as it is, as OrcaSlicer sends it.
const BAMBU_IDS = JSON.parse(readFileSync(new URL('./data/bambu-filament-ids.json', import.meta.url), 'utf8'));

const EVERY = 10 * 60 * 1000;
const SEVERAL = 200;

/** The kinds of printer on a farm: [{ model, count, bambu, high_flow, sliced }]. */
export function printerTypes(printers, presetOf, bundled) {
  const by = new Map();
  for (const p of printers || []) {
    if (p.is_active === false) continue;
    const bambu = String(p.connection_type || 'bambu').toLowerCase() === 'bambu';
    const preset = presetOf(p);
    // OrcaSlicer has no P3C yet. The printer's screen still takes filaments for it.
    const model = preset ? presetParts(preset)?.model : bambu && /^(N11|(BAMBU LAB )?P3C)$/i.test(String(p.model || '').trim()) ? 'Bambu Lab P3C' : null;
    if (!model) continue;
    const t = by.get(model) || by.set(model, { model, count: 0, bambu: false, sliced: (bundled?.printer || []).some((x) => presetParts(x.name)?.model === model) }).get(model);
    t.count += 1;
    if (bambu) t.bambu = true;
  }
  return [...by.values()].sort((a, b) => Number(b.bambu) - Number(a.bambu) || a.model.localeCompare(b.model));
}

export async function migrateFilaments(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS farm_filaments (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filament_id TEXT NOT NULL,
      vendor      TEXT NOT NULL,
      name        TEXT NOT NULL,
      type        TEXT NOT NULL,
      base        TEXT,
      support     BOOLEAN NOT NULL DEFAULT false,
      to_bambu    BOOLEAN NOT NULL DEFAULT true,
      settings    JSONB NOT NULL DEFAULT '{}',
      printers    JSONB NOT NULL DEFAULT '{}',
      source      JSONB,
      -- What is in the Bambu account: { "Bambu Lab H2C": { state, setting_id, print, ... } }
      bambu       JSONB NOT NULL DEFAULT '{}',
      -- Deleted on the page, and kept until its Bambu profiles are gone too.
      deleted_at  TIMESTAMPTZ,
      created_by  TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS farm_filaments_user ON farm_filaments(user_id);
    -- The slicer's vendor: its number goes up whenever what is in it changes.
    CREATE TABLE IF NOT EXISTS farm_filament_bundle (
      user_id  INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 0,
      hash     TEXT
    );`);
}

const pub = (f) => ({
  id: f.id, filament_id: f.filament_id, vendor: f.vendor, name: f.name, type: f.type, base: f.base, support: f.support, to_bambu: f.to_bambu, settings: f.settings, printers: f.printers,
  source: f.source, bambu: Object.fromEntries(Object.entries(f.bambu || {}).map(([m, r]) => [m, { state: r.state, text: r.text || '' }])), updated_at: f.updated_at
});

export function registerFilamentRoutes(app, deps) {
  const { pool, requireUser, actorName = () => null, engineOf, printersOf, presetOf, slicerUrl, library, log = { info() {}, warn() {} } } = deps;
  const fetchImpl = deps.fetchImpl || fetch;
  const pause = deps.pause ?? 400;     // between two presets for Bambu Lab

  // ---- the slicing service's profiles ----
  let bundledAt = 0, bundledNow = null, resolved = new Map();
  async function slicer(path, body) {
    const r = await fetchImpl(slicerUrl + path, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`the slicing service answered ${r.status}`);
    return r.json();
  }
  async function bundled() {
    if (bundledNow && Date.now() - bundledAt < 15 * 60 * 1000) return bundledNow;
    try {
      const b = await slicer('/profiles/bundled');
      // A newer slicer: its profiles are read again.
      if (JSON.stringify(b).length !== bundledNow?.size) resolved = new Map();
      bundledNow = { printer: b.printer || [], filament: b.filament || [], size: JSON.stringify(b).length };
      bundledAt = Date.now();
    } catch (e) {
      if (!bundledNow) throw Object.assign(new Error('The slicing service is not answering, so there is nothing to build a filament on. Try again in a minute.'), { status: 503, cause: e });
    }
    return bundledNow;
  }
  // `plain`: one of the templates the profiles include, which includes nothing itself.
  function resolve(name, plain = false) {
    if (!resolved.has(name)) {
      const asked = slicer('/profiles/resolve', { category: 'filament', profile: { name: 'OpenPrintHQ', inherits: name, from: 'User' } }).then((d) => d.profile || d.resolved || d);
      const p = plain ? asked : asked.then((d) => withIncludes(d, (n) => resolve(n, true)));
      p.catch(() => resolved.delete(name));
      resolved.set(name, p);
    }
    return resolved.get(name);
  }

  // ---- what the farm has ----
  async function typesOf(userId) {
    const b = await bundled();
    const types = printerTypes(await printersOf(userId), presetOf, b);
    for (const t of types) {
      const all = fits(b, 'Generic PLA', t.model);
      const p = all.length ? await resolve(all[0].profile).catch(() => null) : null;
      t.high_flow = all.some(isHighFlow) || (Array.isArray(p?.filament_max_volumetric_speed) && p.filament_max_volumetric_speed.length > 1);
    }
    return types;
  }
  const rows = async (userId, all = false) => (await pool.query(`SELECT * FROM farm_filaments WHERE user_id = $1 ${all ? '' : 'AND deleted_at IS NULL'} ORDER BY lower(vendor), lower(name)`, [userId])).rows;

  // ---- the Bambu account ----
  async function account(userId) {
    const base = await engineOf(userId);
    if (!base) return null;
    const call = async (method, path, body) => {
      const r = await fetchImpl(base + '/api/v1/cloud' + path, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(45000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(typeof d.detail === 'string' ? d.detail : `answered ${r.status}`), { status: r.status });
      return d;
    };
    let have = null;
    return {
      signedIn: async () => { const s = await call('GET', '/status').catch(() => null); return !!s?.is_authenticated && !s.sign_in_expired; },
      list: async () => { have ||= ((await call('GET', '/settings')).filament || []).filter((p) => p.is_custom); return have; },
      create: async (p) => { await wait(pause); const d = await call('POST', '/settings', p); const id = d.setting_id || d.id; if (id) have?.push({ setting_id: id, name: p.name, filament_id: p.setting.filament_id }); return { setting_id: id }; },
      remove: async (id) => { await wait(pause); await call('DELETE', '/settings/' + encodeURIComponent(id)); if (have) have = have.filter((p) => p.setting_id !== id); }
    };
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // One run at a time per farm; a change during a run makes another one follow.
  const running = new Map();
  function kick(userId) {
    const r = running.get(userId);
    if (r) { r.again = true; return r.done; }
    const state = { again: false };
    running.set(userId, state);
    state.done = (async () => {
      do { state.again = false; await run(userId).catch((e) => log.warn(`filaments: ${e.message}`)); } while (state.again);
      running.delete(userId);
    })();
    return state.done;
  }
  async function run(userId) {
    const list = await rows(userId, true);
    if (!list.length) return;
    // Nothing there and nothing wanted there: no need to ask anyone.
    if (!list.some((f) => f.to_bambu || Object.keys(f.bambu || {}).length)) { await pool.query('DELETE FROM farm_filaments WHERE user_id = $1 AND deleted_at IS NOT NULL', [userId]); return; }
    const b = await bundled(), models = (await typesOf(userId)).filter((t) => t.bambu).map((t) => t.model);
    const cloud = await account(userId);
    if (!cloud || !(await cloud.signedIn())) return;
    for (const f of list) {
      // Someone may have changed or deleted it since the list was read.
      const now = (await pool.query('SELECT * FROM farm_filaments WHERE id = $1', [f.id])).rows[0];
      if (!now) continue;
      const theirs = now.deleted_at ? null : knownId(now, await cloud.list());
      if (theirs && !list.some((x) => x.id !== now.id && x.filament_id === theirs)) {
        now.filament_id = theirs;
        await pool.query('UPDATE farm_filaments SET filament_id = $2, updated_at = now() WHERE id = $1', [now.id, theirs]);
      }
      const bambu = await syncOne({ ...now, deleted: !!now.deleted_at }, models, now.bambu, cloud, (m) => cloudPreset(now, m, b, resolve));
      if (now.deleted_at && !Object.keys(bambu).length) await pool.query('DELETE FROM farm_filaments WHERE id = $1', [f.id]);
      else if (JSON.stringify(bambu) !== JSON.stringify(now.bambu)) await pool.query('UPDATE farm_filaments SET bambu = $2 WHERE id = $1', [f.id, bambu]);
      if (Object.values(bambu).some((r) => r.why === 'signed_out')) return;
    }
  }

  // ---- the slicer's vendor ----
  const made = new Map();
  async function vendorOf(userId) {
    const b = await bundled(), models = (await typesOf(userId)).filter((t) => t.sliced).map((t) => t.model), list = await rows(userId);
    const key = createHash('sha256').update(JSON.stringify([b.size, models, list.map((f) => [f.id, f.updated_at])])).digest('hex');
    if (made.get(userId)?.key === key) return made.get(userId).vendor;
    const files = [];
    for (const f of list) files.push(...(await orcaProfiles(f, models, b, resolve)));
    const hash = createHash('sha256').update(JSON.stringify(files)).digest('hex');
    const { rows: [row] } = await pool.query(`
      INSERT INTO farm_filament_bundle (user_id, revision, hash) VALUES ($1, 1, $2)
      ON CONFLICT (user_id) DO UPDATE SET revision = farm_filament_bundle.revision + (farm_filament_bundle.hash IS DISTINCT FROM $2)::int, hash = $2 RETURNING revision`, [userId, hash]);
    const vendor = orcaVendor(files, row.revision);
    made.set(userId, { key, vendor });
    return vendor;
  }

  // ---- routes ----
  const failed = (reply, e) => reply.code(e.status && e.status < 600 ? e.status : 502).send({ error: e.status ? e.message : 'The farm could not do that just now.' });
  const route = (method, path, handler) => app[method](path, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return reply;
    try { return await handler(req, reply, user); } catch (e) { if (!e.status) log.warn(`filaments: ${e.message}`); return failed(reply, e); }
  });

  route('get', '/api/filaments', async (req, reply, user) => {
    const [b, types, list, cloud] = await Promise.all([bundled(), typesOf(user.id), rows(user.id), account(user.id)]);
    return { fields: FIELDS, groups: GROUPS, types: TYPES, bases: basesOf(b), printers: types, bambu: { signed_in: !!cloud && types.some((t) => t.bambu) && (await cloud.signedIn()) }, filaments: list.map(pub) };
  });

  // What a slot of one printer can be set to, by maker: the slicer's filaments and the farm's own, each with the id the
  // printer keeps and its temperature range.
  const slots = new Map();
  async function slicersFor(b, model) {
    const key = `${b.size} ${model}`;
    if (!slots.has(key)) {
      const made = (async () => {
        const list = slotFilaments(b, model), out = new Array(list.length);
        let next = 0;
        await Promise.all(Array.from({ length: 8 }, async () => {
          while (next < list.length) {
            const i = next; next += 1;
            const { profile, ...f } = list[i];
            const p = await slicer('/profiles/resolve', { category: 'filament', profile: { name: 'OpenPrintHQ', inherits: profile, from: 'User' } }).then((d) => d.profile || d.resolved || d).catch(() => null);
            const id = p?.filament_id && (BAMBU_IDS[p.filament_id] || p.filament_id);
            out[i] = p && { id, ...f, low: Number([p.nozzle_temperature_range_low].flat()[0]) || null, high: Number([p.nozzle_temperature_range_high].flat()[0]) || null };
          }
        }));
        const got = out.filter(Boolean);
        // The slicing service went away in the middle: half a list isn't kept.
        if (got.length < list.length) slots.delete(key);
        return got;
      })();
      made.catch(() => slots.delete(key));
      slots.set(key, made);
    }
    return slots.get(key);
  }
  route('get', '/api/filaments/slots', async (req, reply, user) => {
    const printer = (await printersOf(user.id)).find((p) => String(p.id) === String(req.query?.printer || ''));
    if (!printer) throw Object.assign(new Error('That printer is gone.'), { status: 404 });
    const b = await bundled(), model = presetParts(presetOf(printer))?.model || null;
    const own = [];
    for (const f of await rows(user.id)) {
      const set = fits(b, f.base || defaultBase(b, f.type), model)[0];
      const p = settle(f, model, await resolve(set?.profile || `${f.base || defaultBase(b, f.type)} @System`).catch(() => ({})));
      own.push({ ...f, low: Number(p.nozzle_temperature_range_low?.[0]) || null, high: Number(p.nozzle_temperature_range_high?.[0]) || null });
    }
    return { filaments: slotList(await slicersFor(b, model), own) };
  });

  // What the slicer itself uses for a material on each printer: the page shows it in the empty boxes.
  route('get', '/api/filaments/defaults', async (req, reply, user) => {
    const b = await bundled(), type = String(req.query?.type || ''), base = String(req.query?.base || '') || defaultBase(b, TYPES.includes(type) ? type : 'PLA');
    const models = {};
    for (const t of await typesOf(user.id)) {
      const sets = fits(b, base, t.model), fast = sets.find(isHighFlow);
      const p = await resolve(sets[0]?.profile || `${base} @System`).catch(() => null);
      if (!p) continue;
      const q = fast && (await resolve(fast.profile).catch(() => null));
      const settings = { hf: {} };
      for (const [k, f] of FIELD) {
        const v = q ? [[p[k]].flat()[0], [q[k]].flat()[0]] : [p[k] ?? (k === 'chamber_temperature' ? p.chamber_temperatures : undefined)].flat();
        const show = (x) => (x === undefined || x === null || x === 'nil' ? undefined : f.kind === 'code' ? String(x) : String(x).replace(/%$/, ''));
        if (k === 'pressure_advance' && String([p.enable_pressure_advance].flat()[0]) !== '1') continue;
        if (show(v[0]) !== undefined) settings[k] = show(v[0]);
        if (f.hf && t.high_flow && show(v[1]) !== undefined && v[1] !== v[0]) settings.hf[k] = show(v[1]);
      }
      models[t.model] = { settings };
    }
    return { base, models };
  });

  const same = (list, f, id = null) => list.find((x) => x.id !== id && fullName(x).toLowerCase() === fullName(f).toLowerCase());
  async function add(user, body) {
    const { filament: f, error } = checkFilament(body);
    if (error) throw Object.assign(new Error(error), { status: 400 });
    const all = await rows(user.id, true);
    if (same(all.filter((x) => !x.deleted_at), f)) throw Object.assign(new Error(`${fullName(f)} is already here.`), { status: 409 });
    // One that is on its way out keeps its place in the account until it is gone, so a new one takes another id.
    const id = filamentId(fullName(f), (x) => all.some((o) => o.filament_id === x));
    const { rows: [row] } = await pool.query(
      `INSERT INTO farm_filaments (user_id, filament_id, vendor, name, type, base, support, to_bambu, settings, printers, source, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [user.id, id, f.vendor, f.name, f.type, f.base, f.support, f.to_bambu, f.settings, f.printers, f.source, actorName(user)]);
    return row;
  }
  route('post', '/api/filaments', async (req, reply, user) => {
    const row = await add(user, req.body);
    kick(user.id);
    return reply.code(201).send(pub(row));
  });
  route('post', '/api/filaments/several', async (req, reply, user) => {
    const list = Array.isArray(req.body?.filaments) ? req.body.filaments : [];
    if (!list.length || list.length > SEVERAL) throw Object.assign(new Error(`Add 1 to ${SEVERAL} filaments at a time.`), { status: 400 });
    const out = { added: 0, failed: [] };
    for (const f of list) {
      try { await add(user, f); out.added += 1; } catch (e) { if (!e.status) throw e; out.failed.push({ name: fullName(f || {}), error: e.message }); }
    }
    kick(user.id);
    return out;
  });
  route('put', '/api/filaments/:id', async (req, reply, user) => {
    const id = Number(req.params.id), list = await rows(user.id);
    const old = list.find((x) => x.id === id);
    if (!old) throw Object.assign(new Error('That filament is gone.'), { status: 404 });
    const { filament: f, error } = checkFilament(req.body);
    if (error) throw Object.assign(new Error(error), { status: 400 });
    if (same(list, f, id)) throw Object.assign(new Error(`${fullName(f)} is already here.`), { status: 409 });
    // Its filament id stays: a slot set to it on a printer is still this filament.
    const { rows: [row] } = await pool.query(
      `UPDATE farm_filaments SET vendor=$2, name=$3, type=$4, base=$5, support=$6, to_bambu=$7, settings=$8, printers=$9, source=$10, updated_at=now() WHERE id=$1 RETURNING *`,
      [id, f.vendor, f.name, f.type, f.base, f.support, f.to_bambu, f.settings, f.printers, f.source]);
    kick(user.id);
    return pub(row);
  });
  route('delete', '/api/filaments/:id', async (req, reply, user) => {
    const { rowCount } = await pool.query('UPDATE farm_filaments SET deleted_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL', [Number(req.params.id) || 0, user.id]);
    if (!rowCount) throw Object.assign(new Error('That filament is gone.'), { status: 404 });
    kick(user.id);
    return { ok: true };
  });
  route('post', '/api/filaments/send', async (req, reply, user) => { kick(user.id); return { ok: true }; });

  route('get', '/api/filaments/online', async (req) => library.search(req.query?.q));
  route('get', '/api/filaments/online/:source', async (req, reply, user) =>
    library.files(String(req.params.source), String(req.query?.id || ''), (await typesOf(user.id)).map((t) => t.model)));

  // The slicer asks with the version it has, and gets nothing when there is nothing new.
  route('get', '/api/filaments/orca', async (req, reply, user) => {
    const v = await vendorOf(user.id);
    return req.query?.have === v.index.version ? { vendor: VENDOR, version: v.index.version, current: true } : { version: v.index.version, current: false, ...v };
  });

  return {
    kick,
    /** Every ten minutes, for each farm with filaments of its own. */
    start() {
      const round = async () => { for (const { user_id: id } of (await pool.query('SELECT DISTINCT user_id FROM farm_filaments')).rows) await kick(id); };
      const go = () => round().catch((e) => log.warn(`filaments: ${e.message}`));
      setTimeout(go, 60 * 1000).unref();
      // The slot windows' lists take a few seconds to put together the first time, so they are ready before anyone opens one.
      const lists = async () => {
        const b = await bundled();
        for (const { id } of (await pool.query('SELECT id FROM users')).rows) for (const p of await printersOf(id).catch(() => [])) await slicersFor(b, presetParts(presetOf(p))?.model || null);
      };
      setTimeout(() => lists().catch((e) => log.warn(`filaments: ${e.message}`)), 90 * 1000).unref();
      setInterval(go, EVERY).unref();
    }
  };
}
