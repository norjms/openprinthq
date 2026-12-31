// OpenPrintHQ control-plane - printer cameras as named go2rtc streams
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every printer has a list of named cameras:
//
//   - its built-in camera, worked out from what the engine knows about the
//     printer: a Bambu Lab printer's RTSPS feed, a Klipper printer's Moonraker
//     webcam (its live MJPEG stream when it has one), an OctoPrint webcam;
//   - the camera the engine itself has for it (external_camera_url), when set;
//   - any further camera added here by URL, such as a chamber camera.
//
// Each one is a go2rtc stream. In single-tenant mode (tenancy.js) they are all
// registered when the control-plane starts and again whenever the list changes,
// and their health is checked in the background, so a camera is ready before
// anyone opens it and its state can be shown without opening it. The list and
// single frames are served through this control-plane, so a program holding a
// read key (the OpenPrintHQ hub, say) can show a printer's camera without ever
// reaching go2rtc or the printer.
//
// A source URL can carry a password (a Bambu access code, a webcam login). It is
// only ever sent to go2rtc on the internal network; listings show it with the
// credentials removed. camera-address.js reads, encodes and hides them.

import { withoutSecrets } from './apikeys.js';
import { hasLogin, hasPassword, properAddress, withoutLogin } from './camera-address.js';
import { pool } from './db.js';
import { singleTenant } from './tenancy.js';

export const GO2RTC_URL = (process.env.OPHQ_GO2RTC_URL || 'http://openprinthq-go2rtc:1984').replace(/\/+$/, '');
const BAMBU_RTSP_PORT = 322;
const HEALTH_MS = Number(process.env.OPHQ_CAMERA_HEALTH_MS || 5 * 60 * 1000);
const FRAME_TIMEOUT_MS = 15000;
// The engine may first have to start the cloud camera (an H2C with LAN liveview off): that took up to 15 s.
const ENGINE_FRAME_TIMEOUT_MS = 25000;

// An ONVIF camera is kept as onvif://HOST?subtype=PROFILE: go2rtc asks the camera for that stream's address each time it
// connects, and it is an RTSP one (onvif.js finds the streams). So it is treated as an RTSP camera throughout.
const isRtsp = (src) => /^(rtsps?|onvif):/i.test(src || '');

// ---- names -----------------------------------------------------------------

/**
 * The go2rtc stream name of a printer's built-in camera. Single-tenant mode has
 * one engine, so printer ids are unique on their own; otherwise they are
 * namespaced by account, as before, so tenants never collide on a shared go2rtc.
 */
export function builtinStreamName(userId, printerId) {
  return singleTenant() ? `p${Number(printerId)}` : `u${Number(userId)}_p${Number(printerId)}`;
}
export function engineCameraStreamName(userId, printerId) { return `${builtinStreamName(userId, printerId)}_ext`; }
export function extraStreamName(userId, printerId, cameraId) {
  return `${builtinStreamName(userId, printerId)}_c${Number(cameraId)}`;
}

/** Which rows of the cameras table an account sees: everyone's, in single-tenant mode. */
export function scopeFor(inst) {
  if (singleTenant()) return 'single';
  return inst?.subdomain ? `t:${inst.subdomain}` : null;
}

// ---- sources ---------------------------------------------------------------

// Mirror of the engine's supports_rtsp(): which Bambu models expose an RTSP
// camera (vs the A1/P1 chamber-image protocol, which isn't a go2rtc source).
// Only decides whether go2rtc can pull the camera directly. Whether a Bambu
// printer HAS a camera never depends on it (hasBuiltinCamera): a model missing
// here (the H3C, N10, was) still lists its camera, shown through the engine.
export function supportsRtsp(model) {
  if (!model) return false;
  const m = String(model).toUpperCase();
  if (/^(X1|X2|H2|H3|P2)/.test(m)) return true;
  return ['BL-P001', 'C13', 'N6', 'O1D', 'O1C', 'O1C2', 'O1S', 'O1E', 'O2D', 'N7', 'N10'].includes(m);
}

/**
 * Whether the printer has a camera of its own that the farm can show. Every Bambu Lab printer has one, and the
 * engine's picture of it (RTSP, the port 6000 preview, the cloud camera) is what the live view shows, so a Bambu
 * printer lists its camera whether or not go2rtc can pull it directly. Klipper and OctoPrint printers list their
 * webcam. This is the one place that decides it: the Cameras panel, the live view and its source label all read
 * the camera list built from it.
 */
export function hasBuiltinCamera(p) {
  if (!hostOf(p)) return false;
  const type = String(p?.connection_type || '').toLowerCase();
  if (type === 'bambu') return Boolean(p.access_code);
  return builtinSource(p) != null;
}

const hostOf = (p) => String(p?.ip_address || '').trim();
const bracket = (h) => (h.includes(':') && !h.startsWith('[') ? `[${h}]` : h);
const usualWebcam = (host) => `http://${bracket(host)}/webcam/?action=stream`;

/** Absolute URL of a webcam path Moonraker reported, relative to the printer. */
export function absoluteWebcamUrl(host, url) {
  const u = String(url || '').trim();
  if (!u) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
  return `http://${bracket(host)}${u.startsWith('/') ? '' : '/'}${u}`;
}

/**
 * The printer's built-in camera source, or null when it has none go2rtc can use.
 * `webcams` is Moonraker's webcam list for a Klipper printer, when known.
 */
export function builtinSource(p, webcams = null) {
  const host = hostOf(p);
  if (!host) return null;
  const type = String(p.connection_type || '').toLowerCase();
  if (type === 'bambu') {
    if (!p.access_code || !supportsRtsp(p.model)) return null;
    return `rtsps://bblp:${encodeURIComponent(p.access_code)}@${bracket(host)}:${BAMBU_RTSP_PORT}/streaming/live/1`;
  }
  if (type === 'klipper' || type === 'moonraker') {
    const cams = Array.isArray(webcams) ? webcams.filter((w) => w && w.enabled !== false) : [];
    const first = cams.find((w) => w.stream_url) || null;
    return absoluteWebcamUrl(host, first?.stream_url) || usualWebcam(host);
  }
  if (type === 'octoprint') return usualWebcam(host);
  return null;
}

// ---- a Klipper printer's live stream -----------------------------------------

// Moonraker often lists a webcam whose stream_url go2rtc cannot pull: a WebRTC player page (camera-streamer, the
// Snapmaker U1 on Paxx firmware), or only snapshots (the U1's stock firmware). The printer usually serves a plain
// MJPEG stream beside it, so the usual names are tried and the first that answers as one is kept. Each printer is
// checked again after a while, so a change on the printer (new firmware) is picked up without a restart.
const PROBE_TIMEOUT_MS = 4000;
const PROBE_HIT_MS = 10 * 60 * 1000;
const PROBE_MISS_MS = 60 * 1000;
const probed = new Map(); // host and webcam list -> { url, until }

/** The URL with its last path segment replaced by `name` (and its query by `query`), or null. */
function sibling(url, name, query = '') {
  try {
    const u = new URL(url);
    u.hash = '';
    u.search = query;
    u.pathname = u.pathname.replace(/[^/]*$/, name);
    return u.toString();
  } catch { return null; }
}

/**
 * Where a Klipper webcam's MJPEG stream may be, in the order tried: the listed stream, then beside the snapshot
 * and the listed stream, ?action=snapshot turned into ?action=stream, stream.mjpg, stream and ?action=stream.
 */
export function streamCandidates(streamUrl, snapshotUrl) {
  const out = [];
  const add = (u) => { if (u && !out.includes(u)) out.push(u); };
  add(streamUrl);
  for (const u of [snapshotUrl, streamUrl]) {
    if (!u) continue;
    if (/action=snapshot/i.test(u)) add(u.replace(/action=snapshot/i, 'action=stream'));
    add(sibling(u, 'stream.mjpg'));
    add(sibling(u, 'stream'));
    add(sibling(u, '', 'action=stream'));
  }
  return out;
}

/** True when the URL answers 200 as an MJPEG stream. Only the headers are read; the stream is then closed. */
async function answersMjpeg(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), PROBE_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ac.signal, redirect: 'manual' });
    const ok = r.status === 200 && isLiveStream(r.headers.get('content-type'));
    r.body?.cancel().catch(() => {});
    return ok;
  } catch { return false; } finally { clearTimeout(timer); ac.abort(); }
}

/** The first working MJPEG stream of a Klipper printer's enabled webcams, or null when none answers. */
export async function klipperLiveSource(p, webcams) {
  const host = hostOf(p);
  if (!host || !Array.isArray(webcams)) return null;
  const cams = webcams.filter((w) => w && w.enabled !== false);
  if (!cams.length) return null;
  const key = `${host}|${cams.map((w) => `${w.stream_url || ''} ${w.snapshot_url || ''}`).join('|')}`;
  const known = probed.get(key);
  if (known && known.until > Date.now()) return known.url;
  let url = null;
  for (const w of cams) {
    for (const cand of streamCandidates(absoluteWebcamUrl(host, w.stream_url), absoluteWebcamUrl(host, w.snapshot_url))) {
      if (await answersMjpeg(cand)) { url = cand; break; }
    }
    if (url) break;
  }
  probed.set(key, { url, until: Date.now() + (url ? PROBE_HIT_MS : PROBE_MISS_MS) });
  return url;
}

// ---- a webcam only guessed at --------------------------------------------------

// An OctoPrint printer, or a Klipper printer whose Moonraker lists no webcam, may still serve one at the usual
// path, so that path is asked before a camera is listed there: listing it unasked gave every printer without a
// camera one that never showed a picture, and the pages kept asking for it. A webcam seen once stays listed, so
// one that stops later shows as Offline; a path with none is asked again after a minute, so a webcam set up later
// appears on its own.
const usual = new Map(); // URL -> { there, seen, until }

/** What the usual webcam path answers: true (a webcam), false (none there), null (the printer did not answer). */
async function usualWebcamAnswer(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), PROBE_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ac.signal, redirect: 'manual' });
    r.body?.cancel().catch(() => {});
    // One that wants a login is still a webcam.
    return r.status === 401 || r.status === 403 || (r.status === 200 && isLiveStream(r.headers.get('content-type')));
  } catch (e) {
    return e?.cause?.code === 'ECONNREFUSED' ? false : null;
  } finally { clearTimeout(timer); ac.abort(); }
}

/** Whether a printer serves a webcam at the usual path. One that cannot be reached keeps its last answer, else yes. */
export async function usualWebcamThere(p) {
  const url = usualWebcam(hostOf(p));
  const known = usual.get(url);
  if (known && (known.seen || known.until > Date.now())) return known.there;
  const answer = await usualWebcamAnswer(url);
  const there = answer ?? known?.there ?? true;
  usual.set(url, { there, seen: answer === true, until: Date.now() + PROBE_MISS_MS });
  return there;
}

/** True when nothing but the usual path says this printer has a webcam. `webcams` as for builtinSource(). */
export function webcamIsGuess(p, webcams = null) {
  const type = String(p?.connection_type || '').toLowerCase();
  if (type === 'octoprint') return true;
  if (type !== 'klipper' && type !== 'moonraker') return false;
  return !(Array.isArray(webcams) && webcams.some((w) => w && w.enabled !== false));
}

/** Forget what was found, so the next list checks every printer again. */
export function forgetStreamProbes() { probed.clear(); usual.clear(); }

/** True when two sources are the same URL. */
export function sameSource(a, b) {
  if (!a || !b) return false;
  try { return new URL(a).toString() === new URL(b).toString(); } catch { return a === b; }
}

// ---- the engine's camera ---------------------------------------------------

// Plate checks, end photos, layer timelapses, failure detection and the Discord bot take their pictures in the engine,
// which knows one camera per printer. A printer whose own camera the engine can't reach gets the farm's camera there
// (engineShouldHold): as go2rtc's single picture of that stream, so the camera's address and sign-in stay here.
const GIVEN = `${GO2RTC_URL}/api/frame.jpeg?src=`;
export const givenAddress = (stream) => GIVEN + encodeURIComponent(stream);
/** The stream the farm gave the engine for this printer, or null when the engine's camera is its own (or it has none). */
export function givenStream(p) {
  const url = String(p?.external_camera_url || '');
  return url.startsWith(GIVEN) && /^p\d+(_c\d+)?$/.test(url.slice(GIVEN.length)) ? url.slice(GIVEN.length) : null;
}

/**
 * Which of a printer's cameras (its rows of the list) the engine takes its pictures from: a Bambu Lab printer's own, the
 * one the engine found or was given by hand, else the first one switched on here. null when there is none.
 */
export function checkCamera(rows) {
  const on = orderCameras(rows).filter((c) => c.enabled);
  return on.find((c) => c.kind === 'engine') || on.find((c) => c.kind === 'builtin') || on[0] || null;
}

/** The stream the engine should be given, or null when it needs none: it reaches that camera by itself. */
export function engineShouldHold(rows) {
  const c = checkCamera(rows);
  if (!c || c.kind === 'engine' || (c.kind === 'builtin' && c.vendor === 'bambu')) return null;
  return c.stream_name;
}

/** Give each printer in the engine the camera engineShouldHold says, and take back one that is gone. Its own stay. */
export async function tellEngine(base, printers, list, log = console) {
  let n = 0;
  for (const p of printers) {
    const given = givenStream(p);
    if (!given && String(p.external_camera_url || '').trim()) continue;   // one the engine found or somebody set there
    const want = engineShouldHold(list.filter((c) => c.printer_id === Number(p.id)));
    if (given === want && (!want || p.external_camera_enabled)) continue;
    const url = want ? givenAddress(want) : null;
    try {
      const r = await fetch(`${base}/api/v1/printers/${Number(p.id)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ external_camera_url: url, external_camera_type: want ? 'snapshot' : null, external_camera_snapshot_url: url, external_camera_enabled: Boolean(want) })
      });
      if (!r.ok) throw new Error(`engine HTTP ${r.status}`);
      n++;
    } catch (e) { log.warn?.(`[cameras] printer ${p.id}: the engine did not take its camera: ${e.message}`); }
  }
  return n;
}

/** The camera the engine itself holds for this printer, as a go2rtc source. Not one the farm gave it: that is listed already. */
export function engineCameraSource(p) {
  if (!p?.external_camera_enabled || givenStream(p)) return null;
  const url = String(p.external_camera_url || '').trim();
  if (!/^(rtsps?|https?|rtmp):\/\//i.test(url)) return null;
  return properAddress(url) || url;   // the engine may hold one with a plain password in it
}

/** True when the engine holds a camera go2rtc cannot pull (a USB camera on the engine's machine): engine pictures. */
export function engineOnlyCamera(p) {
  return Boolean(p?.external_camera_enabled && String(p.external_camera_url || '').trim() && !givenStream(p) && !engineCameraSource(p));
}

/**
 * An added camera's source with its printer's address put in: a URL whose host is just "printer" (as
 * rtsp://printer:8554/cam) means the printer's own machine, wherever it is now. So a camera served on the
 * printer's machine follows the printer, as when OpenPrintHQ Link gives it a new address; a fixed address would
 * go stale. Any other host is left as it is.
 */
export function onPrinter(source, p) {
  const host = hostOf(p);
  if (!host) return source;
  try {
    const u = new URL(source);
    if (u.hostname.toLowerCase() !== 'printer') return source;
    u.hostname = bracket(host);
    return u.toString();
  } catch { return source; }
}

/** True for an engine answer that streams until closed: a multipart/x-mixed-replace (MJPEG) camera stream. */
export function isLiveStream(contentType) {
  return /^multipart\/x-mixed-replace\b/i.test(String(contentType || ''));
}

/** A source as it may be shown: the scheme, host and path, never a user name or password. */
export function redact(url) {
  const shown = withoutLogin(url);
  if (!shown) return null;
  const s = withoutSecrets(shown);
  return s.includes('@') ? s.replace(/^([^/]*\/\/[^/?#]*).*$/, '$1') : s;   // no more than the host when in doubt
}

// ---- store -----------------------------------------------------------------

export async function migrateCameras() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cameras (
      id          SERIAL PRIMARY KEY,
      scope       TEXT NOT NULL,
      printer_id  INTEGER NOT NULL,
      kind        TEXT NOT NULL DEFAULT 'extra',   -- 'extra' (has a source) | 'builtin' | 'engine' (settings only)
      name        TEXT NOT NULL,
      source      TEXT,
      enabled     BOOLEAN NOT NULL DEFAULT true,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS cameras_scope_printer ON cameras (scope, printer_id);`);
  // One settings row per printer for each of its own cameras.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS cameras_one_setting
                    ON cameras (scope, printer_id, kind) WHERE kind <> 'extra';`);
}

async function rows(scope) {
  const { rows: r } = await pool.query('SELECT * FROM cameras WHERE scope = $1 ORDER BY printer_id, id', [scope]);
  return r;
}

export async function addCamera(scope, printerId, name, source) {
  const { rows: r } = await pool.query(
    `INSERT INTO cameras (scope, printer_id, kind, name, source) VALUES ($1, $2, 'extra', $3, $4) RETURNING *`,
    [scope, printerId, name, source]);
  return r[0];
}

export async function getCamera(scope, id) {
  const { rows: r } = await pool.query(`SELECT * FROM cameras WHERE scope = $1 AND id = $2 AND kind = 'extra'`, [scope, id]);
  return r[0] || null;
}

export async function updateCamera(scope, id, { name, source, enabled }) {
  const { rows: r } = await pool.query(
    `UPDATE cameras SET name = COALESCE($3, name), source = COALESCE($4, source), enabled = COALESCE($5, enabled)
     WHERE scope = $1 AND id = $2 AND kind = 'extra' RETURNING *`,
    [scope, id, name ?? null, source ?? null, enabled ?? null]);
  return r[0] || null;
}

export async function deleteCamera(scope, id) {
  const { rows: r } = await pool.query(
    `DELETE FROM cameras WHERE scope = $1 AND id = $2 AND kind = 'extra' RETURNING *`, [scope, id]);
  return r[0] || null;
}

/** Name or switch off one of a printer's own cameras ('builtin' or 'engine'). */
export async function setOwnCamera(scope, printerId, kind, { name, enabled }) {
  const { rows: r } = await pool.query(
    `INSERT INTO cameras (scope, printer_id, kind, name, enabled) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (scope, printer_id, kind) WHERE kind <> 'extra'
     DO UPDATE SET name = COALESCE($6, cameras.name), enabled = COALESCE($7, cameras.enabled)
     RETURNING *`,
    [scope, printerId, kind, name || defaultName(kind), enabled ?? true, name ?? null, enabled ?? null]);
  return r[0];
}

const defaultName = (kind) => (kind === 'engine' ? 'External camera' : 'Printer camera');

// ---- the list --------------------------------------------------------------

const state = new Map(); // stream name -> { state: 'ONLINE'|'OFFLINE'|'UNKNOWN', checked_at, error }

// Whether go2rtc last got video from each stream (true/false), apart from the camera's health: a Bambu printer
// with LAN liveview off is Online through the engine, yet go2rtc gets nothing from its RTSP port.
const video = new Map();
export function videoOf(stream) { return video.has(stream) ? video.get(stream) : null; }
export function noteVideo(stream, ok) { video.set(stream, Boolean(ok)); }

export function healthOf(stream) { return state.get(stream) || { state: 'UNKNOWN', checked_at: null, error: null }; }
export function noteHealth(stream, ok, error = null) {
  state.set(stream, { state: ok ? 'ONLINE' : 'OFFLINE', checked_at: new Date().toISOString(), error: ok ? null : error });
}

async function engineJson(base, path, timeoutMs = 8000) {
  const r = await fetch(base + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`engine HTTP ${r.status}`);
  return r.json();
}

async function moonrakerWebcams(p) {
  const host = hostOf(p);
  if (!host) return null;
  const port = Number(p.moonraker_port) || 7125;
  try {
    const headers = p.moonraker_api_key ? { 'x-api-key': p.moonraker_api_key } : {};
    const r = await fetch(`http://${bracket(host)}:${port}/server/webcams/list`, { headers, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.result?.webcams || null;
  } catch { return null; }
}

/**
 * Every camera of every printer this account can see, with the source each one
 * pulls from. `withSource` is for the registration path only: what leaves this
 * process through the API carries a redacted source. `seen` is filled with the printers' own records.
 */
export async function cameraList({ base, inst, userId }, { withSource = false, seen = null } = {}) {
  const scope = scopeFor(inst);
  if (!base || !scope) return [];
  const list = await engineJson(base, '/api/v1/printers/');
  const printers = Array.isArray(list) ? list : (list?.printers || list?.items || []);
  const saved = await rows(scope);
  const out = [];
  for (const summary of printers) {
    const pid = Number(summary.id);
    if (!pid) continue;
    // The list omits secrets such as the access code; the printer's own record has them.
    let p = summary;
    try { p = { ...summary, ...(await engineJson(base, `/api/v1/printers/${pid}`)) }; seen?.push(p); } catch { /* keep the summary */ }
    const first = out.length;
    const webcams = String(p.connection_type).toLowerCase() === 'klipper' ? await moonrakerWebcams(p) : null;
    const mine = saved.filter((r) => r.printer_id === pid);
    const setting = (kind) => mine.find((r) => r.kind === kind) || null;
    const vendor = String(p.connection_type || '').toLowerCase();
    const entry = (kind, stream, name, source, enabled, id = null) => {
      const h = healthOf(stream);
      const row = {
        id, printer_id: pid, printer_name: p.name || `Printer ${pid}`, kind, vendor,
        camera_name: name, stream_name: stream, enabled,
        state: enabled ? h.state : 'DISABLED', checked_at: h.checked_at,
        // live: go2rtc pulls it, so it can play as video (and did, the last time it was checked). Otherwise it is
        // shown as pictures, from the engine for a printer's own camera.
        // An added RTSP camera has nothing else to be shown with, so one that was away is always tried again as video.
        live: Boolean(source) && (videoOf(stream) !== false || (kind === 'extra' && isRtsp(source))),
        source: source ? redact(source) : (kind === 'extra' ? null : 'engine')
      };
      // engine: the engine's own camera stream is this very camera, so it can play it where video does not.
      row.engine = kind === 'engine' || (kind === 'builtin' && (vendor === 'bambu' || sameSource(engineCameraSource(p), source)));
      // An added camera says whether it has a user name or password saved, never which.
      if (kind === 'extra') { row.has_login = hasLogin(source); row.has_password = hasPassword(source); }
      if (withSource) row._source = source || null;
      return row;
    };
    let own = null;
    let ownOn = false;
    // A webcam named or switched off here is one someone saw, so it stays listed whatever its path answers now.
    if (hasBuiltinCamera(p) && (setting('builtin') || !webcamIsGuess(p, webcams) || await usualWebcamThere(p))) {
      const s = setting('builtin');
      // A Klipper printer's webcam plays as live video when it serves an MJPEG stream, whatever Moonraker lists.
      own = (webcams && await klipperLiveSource(p, webcams)) || builtinSource(p, webcams);
      ownOn = s ? s.enabled : true;
      out.push(entry('builtin', builtinStreamName(userId, pid), s?.name || defaultName('builtin'), own, ownOn));
    }
    const e = engineCameraSource(p);
    // The engine's camera is listed once: not again when it pulls the very stream the printer's own camera does.
    if ((e && !(ownOn && sameSource(e, own))) || engineOnlyCamera(p)) {
      const s = setting('engine');
      out.push(entry('engine', engineCameraStreamName(userId, pid), s?.name || defaultName('engine'), e, s ? s.enabled : true));
    }
    for (const r of mine.filter((x) => x.kind === 'extra')) {
      out.push(entry('extra', extraStreamName(userId, pid, r.id), r.name, onPrinter(properAddress(r.source) || r.source, p), r.enabled, r.id));
    }
    // checks: the one camera of the printer that plate checks, end photos and timelapses look through.
    if (singleTenant()) { const looks = checkCamera(out.slice(first)); for (const row of out.slice(first)) row.checks = row === looks; }
  }
  return orderCameras(out);
}

/**
 * The order cameras are shown and chosen in: by printer, a chamber camera first, then as they were added. The
 * live view's default camera is the first one switched on in this order, in the browser and here alike.
 */
export function orderCameras(list) {
  const chamber = (c) => (/chamber/i.test(c.camera_name) ? 0 : 1);
  const rank = { builtin: 0, engine: 1, extra: 2 };
  return [...list].sort((a, b) => a.printer_id - b.printer_id || chamber(a) - chamber(b)
    || (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3) || (a.id ?? 0) - (b.id ?? 0));
}

/** The list as the API serves it: in orderCameras order, with nothing private (no source with its password). */
export function forApi(list) {
  return withoutSecrets(orderCameras(list).map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_')))));
}

// ---- go2rtc ----------------------------------------------------------------

export async function registerStream(name, src) {
  const r = await fetch(`${GO2RTC_URL}/api/streams?name=${encodeURIComponent(name)}&src=${encodeURIComponent(src)}`,
    { method: 'PUT', signal: AbortSignal.timeout(5000) });
  return r.ok;
}

// "off": every camera is pulled directly.
const RESTREAM = !/^(off|0|false|no)$/i.test(process.env.OPHQ_GO2RTC_RESTREAM || '');

/**
 * The go2rtc streams of a camera in the list, as [name, source] pairs. An RTSP camera added by address is pulled as
 * one stream (NAME_src) and shown through a second one, which reads the first with go2rtc's own ffmpeg. That copies
 * picture and sound as they are, without encoding anything, and sets two things right that some cameras (a Wyze v4)
 * leave out:
 *
 * - Such a camera signs in and then sends nothing unless its sound is asked for with the picture. go2rtc asks only
 *   for what a viewer wants, and pictures want no sound; ffmpeg asks for both.
 * - It doesn't say beforehand how its video is to be decoded (no sprop-parameter-sets, the SPS and PPS come along
 *   with the pictures). go2rtc then writes made-up settings into the video it sends a browser. Firefox and Chrome
 *   find the right ones on their own; Safari and every other viewer on a Mac, iPhone or iPad stops at the first
 *   pictures. ffmpeg waits for the real ones and passes them on.
 */
export function streamsOf(c) {
  if (!c._source) return [];
  if (c.kind !== 'extra' || !RESTREAM || !isRtsp(c._source)) return [[c.stream_name, c._source]];
  return [[`${c.stream_name}_src`, c._source], [c.stream_name, `ffmpeg:${c.stream_name}_src#video=copy#audio=copy`]];
}

// What was registered from here: stream name -> source.
const registered = new Map();

/**
 * Register a camera of the list with go2rtc: true when all of it is in. A stream go2rtc already holds is left as
 * it is. Registering it again replaces it: whoever is watching keeps the old one with its connection to the camera,
 * and the next viewer opens another. With a picture asked for every two seconds, that was a new sign-in to the
 * camera each time, beside the live view's own.
 */
export async function registerCamera(c) {
  // Two pages that open at once wait for the same registration.
  const key = c.stream_name;
  if (!registering.has(key)) registering.set(key, register(c).finally(() => registering.delete(key)));
  return registering.get(key);
}
const registering = new Map();

async function register(c) {
  const streams = streamsOf(c);
  if (!streams.length) return false;
  if (streams.every(([name, src]) => registered.get(name) === src)) {
    const there = new Set(await ownStreamsInGo2rtc());
    if (streams.every(([name]) => there.has(name))) return true;
  }
  await letGo(c.stream_name);
  for (const [name, src] of streams) {
    registered.delete(name);
    if (!await registerStream(name, src).catch(() => false)) return false;
    registered.set(name, src);
  }
  return true;
}

export async function removeStream(name) {
  registered.delete(name);
  await letGo(name);
  try {
    await fetch(`${GO2RTC_URL}/api/streams?src=${encodeURIComponent(name)}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  } catch { /* already gone, or go2rtc down: nothing to remove */ }
}

// ---- one steady connection -----------------------------------------------------

// go2rtc closes a camera when its last viewer leaves, so a page of single pictures opened and closed an added camera
// every few seconds. In single-tenant mode go2rtc's own "preload" keeps such a camera's connection open for good, one
// for everyone, and opens it again when the camera comes back. It keeps that in its configuration, so a restart of
// either program loses nothing. A camera that was away when it was asked for is asked again at its next use.
// Set to "off", cameras are opened when someone looks at them.
const PRELOAD = !/^(off|0|false|no)$/i.test(process.env.OPHQ_GO2RTC_PRELOAD || '');
const PRELOAD_MS = 10000;
const steady = (c) => c.kind === 'extra' && isRtsp(c._source);
const preloadUrl = (name) => `${GO2RTC_URL}/api/preload?src=${encodeURIComponent(name)}`;
const opening = new Map(); // stream name -> promise

/** Have go2rtc keep an added RTSP camera open. Resolves once it is, or it didn't open: whoever comes next joins it. */
export function keepOpen(c) {
  if (!steady(c) || !PRELOAD || !singleTenant()) return Promise.resolve();
  const name = c.stream_name;
  if (!opening.has(name)) opening.set(name, preload(name).catch(() => {}).finally(() => opening.delete(name)));
  return opening.get(name);
}

async function preload(name) {
  const r = await fetch(`${GO2RTC_URL}/api/preload`, { signal: AbortSignal.timeout(5000) });
  if (r.ok && (await r.json())?.[name]) return;
  await fetch(`${preloadUrl(name)}&video&audio`, { method: 'PUT', signal: AbortSignal.timeout(PRELOAD_MS) });
}

// A camera that gave no picture is left alone for a while, longer each time, so one that is restarting is not met by a
// queue of sign-ins. A printer's own camera needs neither.
const REST_MS = [2000, 5000, 10000, 20000, 30000];
const rests = new Map(); // stream name -> { n, until }

/** Stop keeping a camera open, and forget that it gave no picture: it was removed, or its address changed. */
async function letGo(name) {
  rests.delete(name);
  if (!PRELOAD || !singleTenant()) return;
  // An error is a stream that was not kept open.
  try { await fetch(preloadUrl(name), { method: 'DELETE', signal: AbortSignal.timeout(5000) }); } catch { /* go2rtc down */ }
}

const isJpeg = (buf) => buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8;

async function go2rtcFrame(name, timeoutMs) {
  const r = await fetch(`${GO2RTC_URL}/api/frame.jpeg?src=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(timeoutMs) });
  const buf = Buffer.from(await r.arrayBuffer());
  // go2rtc answers 200 with an empty body when the camera gave it nothing.
  if (!r.ok || !isJpeg(buf)) throw new Error(r.ok ? 'go2rtc got no picture from the camera' : `go2rtc HTTP ${r.status}`);
  return buf;
}

/** One JPEG from a registered stream, or null. Records the stream's health either way. */
export async function frame(name, timeoutMs = FRAME_TIMEOUT_MS) {
  try {
    const buf = await go2rtcFrame(name, timeoutMs);
    noteHealth(name, true);
    noteVideo(name, true);
    return buf;
  } catch (e) {
    noteHealth(name, false, e.message);
    noteVideo(name, false);
    return null;
  }
}

/** The engine's picture of a printer's own camera: the same picture the printer page's live view shows. */
export async function engineFrame(base, printerId, timeoutMs = ENGINE_FRAME_TIMEOUT_MS) {
  const r = await fetch(`${base}/api/v1/printers/${Number(printerId)}/camera/snapshot?t=${Date.now()}`,
    { headers: { accept: 'image/jpeg' }, signal: AbortSignal.timeout(timeoutMs) });
  const buf = Buffer.from(await r.arrayBuffer());
  if (!r.ok || !isJpeg(buf)) throw new Error(`engine camera HTTP ${r.status}`);
  return buf;
}

/**
 * One JPEG from a camera in the list (an entry with its _source), or null; records its health either way. A
 * printer's own Bambu Lab camera comes from the engine first, which reaches it however it can (RTSP, the port
 * 6000 preview, the cloud camera), then from go2rtc; so does the engine's camera when go2rtc cannot pull it. Every
 * other camera comes from go2rtc. So the panel's Online and the picture in the live view come from the same place.
 */
export async function cameraFrame(cam, base, timeoutMs = FRAME_TIMEOUT_MS) {
  const fromEngine = base && ((cam.kind === 'builtin' && cam.vendor === 'bambu') || (cam.kind === 'engine' && !cam._source));
  const tries = [];
  if (fromEngine) tries.push(() => engineFrame(base, cam.printer_id));
  if (cam._source) {
    tries.push(async () => {
      try { const b = await go2rtcFrame(cam.stream_name, timeoutMs); noteVideo(cam.stream_name, true); return b; }
      catch (e) { noteVideo(cam.stream_name, false); throw e; }
    });
  }
  const rest = steady(cam) ? rests.get(cam.stream_name) : null;
  if (rest && rest.until > Date.now()) return null;
  await keepOpen(cam);
  let error = 'no source for this camera';
  for (const t of tries) {
    try {
      const buf = await t();
      noteHealth(cam.stream_name, true);
      rests.delete(cam.stream_name);
      return buf;
    } catch (e) { error = e.message; }
  }
  if (steady(cam)) {
    const n = rest ? rest.n + 1 : 0;
    rests.set(cam.stream_name, { n, until: Date.now() + REST_MS[Math.min(n, REST_MS.length - 1)] });
  }
  noteHealth(cam.stream_name, false, error);
  return null;
}

/** Names of the streams go2rtc holds that this module names (p3, p3_ext, p3_c12, p3_c12_src, u7_p3...), or none. */
export async function ownStreamsInGo2rtc() {
  try {
    const r = await fetch(`${GO2RTC_URL}/api/streams`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return [];
    return Object.keys((await r.json()) || {}).filter((n) => /^(u\d+_)?p\d+(_ext|_c\d+(_src)?)?$/.test(n));
  } catch { return []; }
}

/**
 * Make go2rtc hold exactly the enabled cameras in the list: register each one,
 * and drop streams of cameras that were switched off or removed. Answers how many
 * were registered.
 */
export async function syncStreams(list, previous = new Set()) {
  let n = 0;
  const want = new Set();
  for (const c of list) {
    if (!c.enabled || !c._source) continue;
    for (const [name] of streamsOf(c)) want.add(name);
    if (await registerCamera(c)) n++;
  }
  for (const name of previous) if (!want.has(name)) await removeStream(name);
  return { registered: n, streams: want };
}

// ---- single-tenant background work -----------------------------------------

let known = new Set();
let timer = null;
let running = null;

/**
 * Register every camera, then check each one's health. Runs at start, every few
 * minutes, and after any change to the list. Only in single-tenant mode, where
 * there is one engine and its printers are on this network; in multi-tenant mode
 * cameras are registered when someone opens them, as before.
 */
export function startCameraSync({ engine, log = console }) {
  if (!singleTenant() || timer) return;
  const pass = () => resync({ engine, log }).catch((e) => log.error?.(`[cameras] ${e.message}`));
  setTimeout(pass, 5000);
  timer = setInterval(pass, HEALTH_MS);
  timer.unref?.();
}

let again = false;

export async function resync({ engine, log = console, health = true }) {
  // A change while a pass runs may have missed it: run once more after.
  if (running) { again = true; return running; }
  running = (async () => {
    const ctx = await engine();
    if (!ctx) return { registered: 0 };
    const printers = [];
    const list = await cameraList(ctx, { withSource: true, seen: printers });
    // What go2rtc still holds from before a restart of this process (a removed printer's camera, say) goes too.
    const previous = new Set([...known, ...(await ownStreamsInGo2rtc())]);
    const r = await syncStreams(list, previous);
    known = r.streams;
    await tellEngine(ctx.base, printers, list, log);
    if (health) {
      for (const c of list) {
        if (!c.enabled) continue;
        await cameraFrame(c, ctx.base);
        // A printer's own camera came from the engine: check apart whether go2rtc gets video from it.
        if (c._source && c.kind === 'builtin' && c.vendor === 'bambu') {
          try { await go2rtcFrame(c.stream_name, FRAME_TIMEOUT_MS); noteVideo(c.stream_name, true); }
          catch { noteVideo(c.stream_name, false); }
        }
      }
    }
    log.info?.(`[cameras] ${r.registered} stream(s) registered`);
    return r;
  })().finally(() => {
    running = null;
    if (again) { again = false; resync({ engine, log, health }).catch(() => {}); }
  });
  return running;
}
