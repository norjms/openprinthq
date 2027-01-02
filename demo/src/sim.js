// The demo's stand-in for the hub and the farm: answers their addresses from recorded example data, the live feed
// and what this visitor changed. It has no way out: it never opens a connection, and what it does not know it refuses.
// The service worker (sw.js) runs it in each visitor's browser; serve.mjs runs it for a preview without https.
// SPDX-License-Identifier: AGPL-3.0-or-later
export { cameraKind } from './live.js';
import { cameraKind, printerStates, engineStatus, isBusy, startedAt } from './live.js';

export const RESET_MS = 4 * 3600 * 1000;
export const epochOf = (now) => Math.floor(now / RESET_MS);
const F = '/apps/farm/api', E = F + '/engine/api/v1', M = '/api/mobile/v1';

/** The address an answer was recorded under: no cache-busting, query in order. */
export function keyOf(url) {
  const u = new URL(url, 'http://x');
  for (const k of ['t', '_', 'ka', 'ts', 'v']) u.searchParams.delete(k);
  u.searchParams.sort();
  const q = u.searchParams.toString();
  return u.pathname + (q ? '?' + q : '');
}

const ISO = /"(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(\.\d+)?(Z|\+00:00)?"/g, DAY = /"(\d{4}-\d\d-\d\d)"/g;
/** Moves every date in an answer by `ms`, so that the example's "yesterday" stays yesterday. */
export function shiftDates(text, ms) {
  return text.replace(ISO, (all, d, t, frac, z) => {
    const at = new Date(Date.parse(`${d}T${t}Z`) + ms);
    return Number.isNaN(at.getTime()) ? all : `"${at.toISOString().slice(0, 19)}${frac || ''}${z || ''}"`;
  }).replace(DAY, (all, d) => {
    const at = new Date(Date.parse(`${d}T12:00:00Z`) + ms);
    return Number.isNaN(at.getTime()) ? all : `"${at.toISOString().slice(0, 10)}"`;
  });
}

const SITES = { makerworld: 'MakerWorld', printables: 'Printables', thingiverse: 'Thingiverse', creality: 'Creality Cloud' };
// Answers that say what the printers are doing: they also say whether that is known right now (boot.js tells the visitor).
const LIVE = /\/(status|cover|snapshot|frame\.jpeg|cameras|timeline|instance\/stats)$|^\/api\/farm$|\/mobile\/v1\/printers|\/engine\/api\/v1\/queue\/$/;

export const REFUSALS = {
  printer: ['This is only a demo', 'This is only a demo environment without actual printers connected. In your own OpenPrintHQ this would go to the printer.'],
  upload: ['Uploads are off in the demo', 'The demo has its own example models, so nothing can be uploaded or imported here. In your own OpenPrintHQ you can add models from your computer or a model site.'],
  make: ['Not in the demo', 'In your own OpenPrintHQ this makes a model from the file, with its picture and print settings, and opens it. The demo keeps its own example models.'],
  store: ['The shops here are made up', 'The demo is not connected to a real store, so nothing is sold, shipped or refunded.'],
  account: ['Not in the demo', 'Settings, accounts, sign-ins, keys and connections can be looked at here, but not changed.'],
  other: ['Not in the demo', 'This is only a demo, so this change is not made.']
};

// Requests a page makes by itself, which are answered with a quiet no.
const QUIET = [/\/camera\/(webrtc|mse|ice)/, /\/api\/auth\/me$/, /\/(discover|discovery)\b.*status/, /\/orca-cloud\/device\/poll$/];
const PRINTER = [/\/printers\/[^/]+\/(?!groups)/, /\/printers\/\d+$/, /\/queue\/[^/]+\/(start|stop|release)$/, /\/queue\/$/, /\/print$/, /\/plate-checks\//, /\/smart-plugs\/\d+\/control/, /\/batch\b/, /\/api\/farm\/(jobs|printers|sync|alarms)/, /\/add-to-queue$/, /\/camera/, /\/hms\//, /\/drying\//, /\/maintenance\/tasks\/\d+\/service$/, /\/quotes\/\d+\/approve$/, /\/spools\/\d+\/(move|(un)?assign)$/, /\/assignments\b/];
const UPLOAD = [/\/storage\//, /\/library\/files$/, /\/files$/, /\/images$/, /\/upload$/, /\/ingest$/, /\/replace$/, /\/import$/, /\/evidence$/, /\/document$/, /\/wordmark$/, /\/api\/models$/, /\/slice(-all)?$/, /\/bulk-slice$/, /\/reslice$/, /\/library\//, /\/clip\//, /\/versions$/, /convert-ini$/];
const STORE = [/\/ship$/, /\/push$/, /\/live$/, /\/bulk-(push|live)$/, /\/stores\b/, /\/refuse$/, /\/send-invoice$/, /\/order$/, /purchase-orders$/, /\/quotes\/store$/, /\/api\/actions\//];
const ACCOUNT = [/key/, /\/connections?\b/, /\/connectors?\b/, /\/login$/, /\/logout$/, /cloud/, /\/people$/, /\/users\b/, /\/invites?\b/, /\/team\b/, /\/teams\b/, /\/admin\//, /\/instance\b/, /\/pairings?/, /\/push\//, /\/tv\//, /\/account\//, /token/, /\/ai\//, /\/apps\//, /\/platform\//, /\/oauth/, /\/settings/, /\/notifications/, /\/discovery\//, /\/setup\//, /password/, /signup/];

export function refusal(path) {
  if (QUIET.some((r) => r.test(path))) return null;
  // Settings, keys and uploads first: a camera's address or a printer's upload is not a print.
  if (/\/(add-to-queue|(re)?print)$/.test(path)) return 'printer';
  if (/\/make-model$/.test(path)) return 'make';
  if (/\/actions\/license-recheck$/.test(path)) return 'other';
  for (const [kind, list] of [['upload', UPLOAD], ['printer', PRINTER], ['store', STORE], ['account', ACCOUNT]]) if (list.some((r) => r.test(path))) return kind;
  return 'other';
}

// How this visitor wants pages to look (Settings, Just for you), which the farm's pages follow.
const AIDS = ['underline', 'focus', 'targets', 'font', 'motion'];
const COLORS = (p) => Object.fromEntries(['accent', 'tint'].filter((k) => /^#[0-9a-f]{6}$/i.test(p?.[k] || '')).map((k) => [k, p[k].toLowerCase()]));
const look = (p) => ({ ...(p?.text_scale ? { reduce_transparency: p.reduce_transparency || 'auto', text_scale: p.text_scale, a11y: p.a11y || [] } : {}), ...COLORS(p) });
// Two example sensors: one of a printer, one of a place without a name of its own.
const SENSOR = { printer_id: null, location_id: null, device_class: null, unit: null, value: null, alerting: false, reachable: true, block_print: false, notify_on_alert: false, alert_state: null, alert_above: null, alert_below: null, last_changed: null, shown: true };
const SENSORS = [{ ...SENSOR, id: 1, printer_id: 1, name: 'Enclosure door', entity_id: 'binary_sensor.enclosure_door', kind: 'binary', device_class: 'door', state: 'off', alert_state: 'on', block_print: true }, { ...SENSOR, id: 2, location_id: 1, name: 'Dry box humidity', entity_id: 'mqtt:shelf/box#humidity', kind: 'numeric', unit: '%', state: '18', value: 18, alert_above: 30 }];
const json = (d, status = 200, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: typeof d === 'string' ? d : JSON.stringify(d) });
// Two sample machines on the Laser overview. Nothing here talks to a real one.
const machines = () => ({
  can_change: false,
  models: [{ id: 'p2s', label: 'xTool P2S', by: 'address' }, { id: 'f1ultra', label: 'xTool F1 Ultra', by: 'address' }, { id: 'e1', label: 'eufyMake E1', by: 'account' }],
  machines: [
    { id: 1, model: 'p2s', label: 'xTool P2S', name: 'Big laser', host: null, seen_at: new Date().toISOString(), status: { state: 'working', text: 'Working', elapsed_s: 754, laser_w: ['55'] } },
    { id: 2, model: 'e1', label: 'eufyMake E1', name: 'UV printer', host: null, seen_at: new Date().toISOString(),
      status: { state: 'idle', text: 'Idle', waste_full: 40, supplies: [['Cyan', '#00AEEF', 90], ['Magenta', '#EC008C', 41], ['Yellow', '#FFF200', 77], ['Black', '#231F20', 64], ['White', '#FFFFFF', 22], ['Gloss', '#D9E3E8', 58]].map(([label, color, percent]) => ({ label, color, percent, missing: false })) } },
  ],
});
// Devices, Desktop app: one example computer. An example of what a printer's settings offer, as the engine says it.
const computers = () => ({ computers: [{ id: 1, name: 'Desk Mac', system: 'macOS 26', version: '0.1.3', person: 'Casey Example', connected_at: new Date(Date.now() - 6 * 86400e3).toISOString(), last_seen: new Date(Date.now() - 2 * 3600e3).toISOString(), expires_at: null, this_one: false }] });
const CAMERA_NOTE = 'The print goes on without the checks that camera makes.';
const AUTO_CLEAR = { every_seconds: 30, window_minutes: 20, max_tries: 3, recent: [],
  choices: [['0500_8072', 'The live view camera is blocked.', CAMERA_NOTE], ['0500_8084', 'The live view camera is dirty.', CAMERA_NOTE], ['0500_8062', 'The build plate marker was not found.', "Check that the plate is on and straight: this alert can also mean that it isn't."]]
    .map(([code, message, note]) => ({ source: 'bambu', code, message, note, on: false, seen: 0, last_seen: null, pauses: true })),
  kept_out: [['Heat, fans and fire', 'going on could overheat the printer'], ['Doors and covers', 'somebody may have a hand inside'], ['Filament that ran out or didn\'t load', 'the print would go on without plastic']].map(([what, why]) => ({ what, why })) };
/** What the slot window offers: a plain filament of each material. */
const SLOT_FILAMENTS = [['PLA', 'GFL99', 190, 240], ['PETG', 'GFG99', 220, 270], ['ABS', 'GFB99', 240, 280], ['ASA', 'GFB98', 240, 280], ['TPU', 'GFU99', 200, 250], ['PC', 'GFC99', 260, 300]]
  .map(([type, id, low, high]) => ({ id, title: `Generic ${type}`, vendor: 'Generic', type, low, high, own: false }));
const refuse = (kind) => (kind ? json({ detail: REFUSALS[kind][1], error: REFUSALS[kind][1] }, 403, { 'x-ophq-demo': kind }) : json({ detail: 'not in the demo', error: 'not in the demo' }, 404));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const clone = (o) => structuredClone(o);
const hexOf = (c) => (c ? '#' + String(c).replace('#', '').slice(0, 6).toUpperCase() : null);

/**
 * data: {at, answers: {key: {json} | {blob, type, size}}, recorded: {printers, stats}, found, timelapses?}
 * Answers of handle(): {status, headers, body: string} | {status, headers, blob: name} | {status, headers, feed: 'cam'|'pic', n}
 */
export function createSim(data) {
  let epoch = null, A = null, ops = [], shift = 0;
  const NAMES = Object.fromEntries(data.recorded.printers.map((p) => [p.n, p.name])), NUM = Object.fromEntries(data.recorded.printers.map((p) => [p.name, p.n]));

  function reset(now) {
    epoch = epochOf(now);
    shift = epoch * RESET_MS - data.at;       // at each reset the example is as it was when it was recorded
    A = new Map(); ops = [];
  }
  const raw = (key) => { // an answer as this visitor has it: a copy, dated for this reset
    if (A.has(key)) return A.get(key);
    const r = data.answers[key];
    if (!r || !('json' in r)) return undefined;
    const v = JSON.parse(shiftDates(JSON.stringify(r.json), shift));
    A.set(key, v);
    return v;
  };

  // ---- what is done by hand before an order ships ----
  const steps = () => raw('/api/order-steps') || [{ id: 'check', name: 'Check the prints' }, { id: 'pack', name: 'Pack' }];
  const orderSteps = (o) => steps().map((x) => ({ ...x, done: !!o.done?.[x.id], by: o.done?.[x.id]?.by || null, at: o.done?.[x.id]?.at || null })).filter((x) => x.done || ['processing', 'on-hold', 'pending'].includes(o.status));

  // ---- finished pieces on the shelf ----
  const shelf = (path) => {
    const id = +path.split('/')[3], own = Object.values(data.answers).map((x) => x.json?.product).find((x) => x?.id === id);
    const row = (v, n) => ({ variant_id: v?.id ?? null, sku: v?.sku || own?.sku || '', color_name: v?.color_name ?? null, color_hex: v?.color_hex ?? null, count: 2 + n, minimum: 0, coming: 0, declined: false, problem: null });
    const colors = own?.color_mode === 'options' ? (own.variants || []).filter((v) => v.active) : [];
    return { rows: colors.length ? colors.map(row) : [row(null, 0)] };
  };

  // ---- what the printers are doing ----
  function world(now, feed) {
    const live = feed && feed.state && now - feed.at < 90_000 ? feed.state : null;
    const st = printerStates(data.recorded.printers, live?.status);
    return { live, st, stats: live?.stats || data.recorded.stats, spools: live?.spools || [], camera: (n) => cameraKind(live, n), pics: live?.pics || [] };
  }
  const running = (w, n) => isBusy(w.st[n]?.status);
  const until = (now, w, n) => new Date(now + (w.st[n].status.remaining_time || 0) * 60000).toISOString();

  function mobilePrinter(p, w, now) {
    const n = NUM[p.name], s = w.st[n]?.status;
    if (!s) return p;
    const state = String(s.state || '').toUpperCase(), busy = isBusy(s);
    const out = { ...p, state: s.connected ? state.toLowerCase() || null : 'offline', online: !!s.connected, busy, ready: !!s.connected && !busy && !s.awaiting_plate_clear && !['FINISH', 'FAILED'].includes(state), progress: s.progress ?? null, eta_minutes: s.remaining_time ?? null,
      file: s.subtask_name ?? null, job: s.subtask_name ?? null, layer: s.layer_num ?? null, total_layers: s.total_layers ?? null, temps: s.temperatures ?? null, nozzle_temp: s.temperatures?.nozzle ?? null, bed_temp: s.temperatures?.bed ?? null, error: null };
    if ('job_name' in p) Object.assign(out, { job_name: s.subtask_name ?? null, cover_available: !!(s.has_picture && s.subtask_name), has_camera: n !== 2 });
    if ('eta' in p) out.eta = busy ? until(now, w, n) : null;
    if (p.loaded) out.loaded = loaded(p.loaded, w);
    return out;
  }
  const slotLabel = (a, t, two) => (a === 255 ? (two ? (t === 0 ? 'External left' : 'External right') : 'External') : a >= 128 ? `HT ${a - 127}` : `AMS ${String.fromCharCode(65 + a)} slot ${t + 1}`);
  function loaded(base, w) {
    const n = base.printer_id, s = w.st[n]?.status || {}, two = base.nozzle_count > 1;
    const live = (t) => (t.tray_type ? { tray_type: t.tray_type, tray_color: t.tray_color, tray_sub_brands: t.tray_sub_brands, remain: t.remain } : null);
    const slots = (s.ams || []).flatMap((a) => (a.tray || []).map((t) => ({ ams_id: a.id, tray_id: t.id, label: slotLabel(a.id, t.id, two), ams_type: a.is_ams_ht ? 'AMS HT' : 'AMS', extruders: [s.ams_extruder_map?.[a.id] ?? 0], fixed: true, source: 'printer', extruder_index: s.ams_extruder_map?.[a.id] ?? 0, assignment: null, live: live(t) })));
    const ext = w.spools.filter((x) => x.printer === n && x.ams_id === 255);
    for (const e of base.slots) { const x = ext.find((y) => y.tray_id === e.tray_id); slots.push({ ...e, live: x ? { tray_type: x.material, tray_color: x.rgba } : null }); }
    for (const x of ext) if (!slots.some((y) => y.ams_id === 255 && y.tray_id === x.tray_id)) slots.push({ ams_id: 255, tray_id: x.tray_id, label: n === 4 ? `Tool ${x.tray_id + 1}` : slotLabel(255, x.tray_id, two), ams_type: 'External', extruders: [x.tray_id], fixed: true, source: 'printer', extruder_index: x.tray_id, assignment: null, live: { tray_type: x.material, tray_color: x.rgba } });
    if (n === 4) for (const y of slots) if (y.ams_id === 255) y.label = `Tool ${y.tray_id + 1}`;
    return { ...base, active_extruder: s.active_extruder ?? null, slots };
  }

  // The spools in the printers right now, as rows of the filament library. Numbered apart from the library's own.
  function loadedSpools(w) {
    const like = raw(`${E}/inventory/spools`)[0];
    return w.spools.map((x, i) => ({ a: x, spool: { ...like, id: 9001 + i, material: x.material, subtype: x.subtype, color_name: x.color_name, rgba: x.rgba, brand: x.brand, label_weight: x.label_weight || 1000, weight_used: x.weight_used ?? 0, cost_per_kg: null, storage_location: `In ${NAMES[x.printer]}`, location_id: null } }));
  }

  /** A queue row that is printing now, with the real print's name. null when that printer has none. */
  function queueNow(row, w, n, now, set) {
    if (!running(w, n)) return null;
    const s = w.st[n].status;
    return set({ ...row, started_at: new Date(startedAt(s, now)).toISOString() }, s);
  }
  const queueList = (w, now) => raw(`${E}/queue/`).map((q) => (q.status !== 'printing' ? q : queueNow(q, w, q.printer_id, now, (r, s) => (
    { ...r, library_file_id: null, library_file_name: s.subtask_name || 'Print', library_file_thumbnail: null, print_time_seconds: null, filament_used_grams: null, filament_type: null, filament_color: null, project_id: null, plate_id: null })))).filter(Boolean);
  const farmQueue = (list, w, now) => list.map((q) => (q.status !== 'printing' ? q : queueNow(q, w, NUM[q.printer], now, (r, s) => (
    { ...r, progress: s.progress, name: s.subtask_name || 'Print', model: null, material: null, filament_g: null, est_time_s: null, orders: [] })))).filter(Boolean);

  function timeline(w, now) {
    const text = JSON.stringify(data.answers['/api/farm/timeline'].json);
    const d = JSON.parse(shiftDates(text, now - data.at));
    for (const lane of d.lanes) {
      const n = NUM[lane.printer], s = w.st[n]?.status, first = lane.bars[0]?.status === 'printing' ? lane.bars.shift() : null;
      Object.assign(lane, { online: !!s?.connected, state: s?.connected ? String(s.state || '').toLowerCase() : 'offline' });
      const free = now + (running(w, n) ? (s.remaining_time || 0) * 60000 : 0) + (d.turnaround_minutes || 0) * 60000;
      if (lane.bars.length) { const by = free - Date.parse(lane.bars[0].start); for (const b of lane.bars) { b.start = new Date(Date.parse(b.start) + by).toISOString(); b.end = new Date(Date.parse(b.end) + by).toISOString(); } }
      if (running(w, n)) lane.bars.unshift({ orders: [], model_id: null, estimated: true, status: 'printing', job: first?.job || `now-${n}`, name: s.subtask_name || 'Print', start: new Date(startedAt(s, now)).toISOString(), end: until(now, w, n) });
      if (!lane.online) lane.bars = [];
    }
    return d;
  }

  const cameras = (w) => data.recorded.printers.filter((p) => p.n !== 2).map((p) => ({ id: null, printer_id: p.n, printer_name: p.name, kind: 'builtin', vendor: p.connection_type, camera_name: 'Printer camera', stream_name: `p${p.n}`, enabled: true,
    state: { on: 'ONLINE', starting: 'UNKNOWN', off: 'OFFLINE' }[w.camera(p.n)], checked_at: null, live: false, source: 'engine', engine: false }));
  const camera = (w, n) => { const kind = w.camera(n); return kind === 'on' ? { status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' }, feed: 'cam', n } : cameraSign(kind, n); };
  const mobileSpool = (s, a) => ({ id: s.id, code: `S${s.id}`, filament_id: null, vendor: s.brand, name: s.color_name || s.material, material: s.material, subtype: s.subtype, color_hex: hexOf(s.rgba), color_name: s.color_name, remaining_g: Math.max(0, s.label_weight - s.weight_used), label_weight_g: s.label_weight, location: s.storage_location, location_id: s.location_id,
    location_code: null, assigned: a ? { printer: NAMES[a.printer], printer_id: a.printer, ams_id: a.ams_id, tray_id: a.tray_id, slot_label: slotLabel(a.ams_id, a.tray_id, false) } : null, barcode: null, archived: false, note: null, source: 'farm' });

  // ---- reading ----
  function read(url, now, feed) {
    const path = url.pathname, q = url.searchParams, key = keyOf(url.href), w = world(now, feed);
    let m;
    // live
    if ((m = path.match(new RegExp(`^${E}/printers/(\\d+)/status$`)))) { const b = raw(key); return b ? json(engineStatus(b, Number(m[1]), w.st[m[1]])) : null; }
    if ((m = path.match(new RegExp(`^${E}/printers/(\\d+)/cover$`)))) {
      const s = w.st[m[1]];
      return s?.real && w.pics.includes(Number(m[1])) ? { status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' }, feed: 'pic', n: Number(m[1]) } : json({ detail: 'no picture' }, 404);
    }
    if ((m = path.match(new RegExp(`^${E}/printers/(\\d+)/camera/snapshot$`)))) return m[1] === '2' ? json({ detail: 'This printer has no camera.' }, 404) : camera(w, Number(m[1]));
    if (path === `${F}/cameras/frame.jpeg`) return camera(w, Number((q.get('src') || '').slice(1)));
    if ((m = path.match(new RegExp(`^${M}/printers/([^/]+)/snapshot$`)))) return camera(w, NUM[decodeURIComponent(m[1])]);
    if (path === `${F}/cameras`) return json({ streams: cameras(w) });
    if ((m = path.match(new RegExp(`^${F}/camera/capability/(\\d+)$`)))) return json({ ...raw(key), cameras: m[1] === '2' ? 0 : 1, stream_name: m[1] === '2' ? null : `p${m[1]}` });
    if (path === '/api/farm/cameras') return json({ cameras: Object.fromEntries(data.recorded.printers.map((p) => [p.name, p.n === 2 ? 'none' : 'on'])) });
    if (path === `${E}/queue/`) return json(queueList(w, now));
    if (path === `${E}/ha-sensors/overview`) return json(SENSORS);
    if (path === `${E}/esphome-devices/`) return json([]);
    if (path === `${E}/system/live`) { const wave = (n) => Math.round((Math.sin(now / 9000 + n) + 1) * 80) / 10; return json({ cpu: { percent: 14 + wave(0), count: 8, load: 0.9, temperature_c: 48 + wave(1) / 4 }, memory: { total_bytes: 16e9, used_bytes: 6.1e9, percent_used: 38 }, disk: { total_bytes: 5e11, used_bytes: 1.7e11, free_bytes: 3.3e11, percent_used: 34 }, network: { scope: 'container', received_per_second: 9e5 + wave(2) * 4e4, sent_per_second: 6e4 + wave(3) * 2e3 } }); }
    if (path === `${E}/system/info`) return json({ app: { version: 'demo' }, system: { platform: 'Linux', platform_release: '6.8', architecture: 'x86_64', uptime_formatted: '12d 3h' }, database: { version: 'PostgreSQL 16' }, storage: { database_size_formatted: '84.0 MB', archive_size_formatted: '2.1 GB' }, printers: { connected: Object.keys(NAMES).length, total: Object.keys(NAMES).length } });
    if (path === '/api/skus') return json(skuList());
    if (path === '/api/order-steps') return json(steps());
    if (path === '/api/orders') return json(raw(key).map(({ done, ...o }) => ({ ...o, steps: orderSteps({ ...o, done }), problem: o.problem || null })));
    if (path === '/api/sku-aliases') return json(raw(path) || []);
    if (path === '/api/orders/print-files') return json((raw(`${E}/library/files`) || []).filter((x) => /\.(gcode|gcode\.3mf)$/i.test(x.filename || '')).map((x) => ({ id: x.id, name: x.filename })));
    if ((m = path.match(new RegExp(`^${E}/(queue|archives)/(\\d+)/objects$`)))) { // a plate of three, for every example job
      const out = (m[1] === 'queue' && raw(`${E}/queue/`).find((x) => x.id === Number(m[2]))?.skip_objects) || [];
      return json({ can_skip: true, kind: 'bambu', objects: ['Part 1', 'Part 2', 'Part 3'].map((name, i) => ({ id: i + 1, name, x: null, y: null, skipped: out.includes(i + 1) })) });
    }
    if (path === '/api/farm/files') {      // which of the farm's files belong to a model, as routers/loose_files.py answers
      const own = Object.fromEntries(models().flatMap((x) => (raw(`/api/models/${x.id}`)?.files_all || []).filter((f) => f.farm_file_ref).map((f) => [f.farm_file_ref, { model_id: x.id, code: x.code, name: x.name }])));
      const files = raw(`${E}/library/files`);
      return json({ loose: files.filter((f) => !own[f.id]).length, in_models: Object.fromEntries(files.filter((f) => own[f.id]).map((f) => [f.id, own[f.id]])), may: { make_model: true, upload: true } });
    }
    if (path === `${E}/library/files`) return json(raw(path));
    if (path === `${E}/library/folders`) return json([]);
    if (path === `${E}/library/tags`) { const by = new Map(); for (const f of raw(`${E}/library/files`)) for (const t of f.tags || []) by.set(t.id, { ...t, file_count: (by.get(t.id)?.file_count || 0) + 1 }); return json([...by.values()]); }
    if (path === '/api/farm') {
      const d = raw(key), printers = d.printers.map((p) => { const x = mobilePrinter(p, w, now); return Object.fromEntries(Object.keys(p).map((k) => [k, x[k]])); });
      return json({ ...d, printers, queue: farmQueue(d.queue, w, now), synced_at: new Date(now - 40_000).toISOString() });
    }
    if (path === `${M}/queue`) return json({ jobs: farmQueue(raw(key).jobs, w, now) });
    if (path === '/api/farm/jobs') { const d = raw('/api/farm/jobs?limit=200'), list = Array.isArray(d) ? d : d.jobs || d.items, s = (q.get('q') || '').toLowerCase(), hit = farmQueue(list.filter((x) => JSON.stringify(x).toLowerCase().includes(s)), w, now); return json(Array.isArray(d) ? hit : { ...d, [d.jobs ? 'jobs' : 'items']: hit }); }
    if (path === '/api/farm/settings') return json({ spool_archive: false, spool_archive_g: 5, filament_low_g: 150, door_minutes: 5, door_materials: ['ABS', 'ASA', 'PA', 'PC', 'PPA', 'PPS'], ...raw(path) });
    // Settings the recorded engine did not have yet, and the Discord bot, which is off.
    if (path === `${E}/settings`) return json({ energy_price_times: '', queue_no_new_jobs: '', finish_photo_moment: 'best', finish_photo_delay_seconds: 10, ...raw(path) });
    if (path === `${E}/chat-agent/config`) return json({ enabled: false, discord_enabled: false, allow_dms: false, discord_allowed_channels: [], discord_allowed_guilds: [], discord_bot_token_set: false, discord_bot_token_from_env: false, status: { discord: { running: false, error: null } } });
    if (path === `${E}/chat-agent/links`) return json([]);
    if (path === '/api/farm/timeline') return json(timeline(w, now));
    if (path === `${M}/printers`) return json({ printers: raw(key).printers.map((p) => mobilePrinter(p, w, now)) });
    if ((m = path.match(new RegExp(`^${M}/printers/[^/]+(/loaded)?$`))) && raw(key)) return json(m[1] ? loaded(raw(key), w) : mobilePrinter(raw(key), w, now));
    if (path === `${F}/instance/stats`) { const st = Object.values(w.st), t = w.stats || {}; return json({ printersTotal: st.length, printersOnline: st.filter((s) => s.status.connected).length, activeJobs: st.filter((s) => isBusy(s.status)).length, queued: queueList(w, now).filter((x) => x.status === 'pending').length, totalPrints: t.total_prints ?? null, successRate: t.total_prints ? Math.round((t.successful_prints / t.total_prints) * 100) : null }); }
    if (path === `${E}/archives/stats`) return json({ ...raw(key), ...(w.stats || {}), printer_names: NAMES });
    if (path === `${E}/inventory/spools`) return json([...raw(path).filter((x) => !x.archived_at || q.get('include_archived') === 'true'), ...loadedSpools(w).map((x) => ({ ...x.spool, storage_location: null }))]);
    if (path === `${E}/filament-matching/aliases`) return json([]);
    if (path === `${M}/filaments`) return json({ filaments: [] });
    if (path === `${M}/labels/address`) return json({ address: 'https://your-hub.example', own: 'https://your-hub.example' });
    if (path === `${M}/labels/printers`) return json({ printers: [], formats: [] });
    if (path === `${M}/labels/file`) return { status: 200, headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }, body: LABEL };
    if (path === `${E}/inventory/assignments`) return json(loadedSpools(w).map(({ a, spool }, i) => ({ id: i + 1, spool_id: spool.id, printer_id: a.printer, printer_name: NAMES[a.printer], ams_id: a.ams_id, tray_id: a.tray_id, fingerprint_color: a.rgba, fingerprint_type: a.material, extruder_index: null, created_at: spool.created_at, spool, configured: true, pending_config: false, ams_label: null, printer_model: NAMES[a.printer] })));
    if (path === `${M}/locations`) { const rows = raw(`${E}/inventory/locations`) || [], under = (id) => rows.filter((l) => l.parent_id === id && l.id !== id).map((l) => ({ ...l, spools: [], children: under(l.id) })); return json({ locations: under(null) }); }
    if (path === `${M}/spools`) { const t = (q.get('q') || '').toLowerCase(); return json({ source: 'farm', spools: [...loadedSpools(w).map((x) => mobileSpool(x.spool, x.a)), ...raw(`${E}/inventory/spools`).filter((s) => !s.archived_at).map((s) => mobileSpool(s, null))].filter((s) => !t || JSON.stringify(s).toLowerCase().includes(t)) }); }
    if (path === '/api/nav/v1') { const d = raw('/api/nav/v1'), hidden = raw('/api/me')?.prefs?.hidden_pages || []; return json({ ...d, hidden, look: look(raw('/api/me')?.prefs), groups: q.get('all') ? d.groups : d.groups.map((g) => ({ ...g, items: g.items.filter((i) => !hidden.includes(i.id)) })).filter((g) => g.items.length) }); }
    if ((m = path.match(new RegExp(`^${E}/printers/(\\d+)/nozzles$`)))) { const st = raw(`${E}/printers/${m[1]}/status`), own = w.st[m[1]]?.status?.nozzles, list = [own, st?.demo_base?.nozzles, st?.nozzles].find((l) => l?.length) || [{}], two = list.length === 2; return json({ nozzle_count: list.length, rack: [], nozzles: list.map((x, i) => ({ extruder_index: i, position: two ? (i ? 'left' : 'right') : `T${i}`, diameter_mm: Number(x.nozzle_diameter) || 0.4, nozzle_type: /^(hardened|stainless)_steel$/.test(x.nozzle_type) ? x.nozzle_type : 'hardened_steel', volume_type: 'Standard', source: 'mqtt', active: !i })) }); }
    if (path === `${F}/health`) return json({ ok: true, service: 'demo', ts: now });

    // lists that take a search
    if (path === '/api/models') {
      let items = models();
      const s = (q.get('q') || '').toLowerCase(), cat = q.get('category');
      if (s) items = items.filter((x) => `${x.name} ${x.code} ${x.sku} ${x.designer} ${x.category}`.toLowerCase().includes(s));
      if (cat) items = items.filter((x) => x.category === cat || slug(x.category) === cat || String(categoryId(x.category)) === cat);
      items = items.filter((x) => (x.status === 'archived') === (q.get('status') === 'archived'));
      if (q.get('favorite')) items = items.filter((x) => String(!!x.favorite) === q.get('favorite'));
      if (q.get('live')) items = items.filter((x) => String(x.live) === q.get('live'));
      if (q.get('attention') === 'supplies') items = items.filter((x) => x.units === 0);
      const sort = q.get('sort'), by = { name: (a, b) => a.name.localeCompare(b.name), code: (a, b) => a.code.localeCompare(b.code) }[sort];
      items = by ? [...items].sort(by) : items;
      const per = num(q.get('per'), 60), page = num(q.get('page'), 1), d = raw('/api/models?page=1&per=60&sort=recent');
      return json({ ...d, total: items.length, items: items.slice((page - 1) * per, page * per) });
    }
    if (path === '/api/slicing/grid') {
      const d = raw('/api/slicing/grid?limit=100&offset=0&q=&state='), s = (q.get('q') || '').toLowerCase(), st = q.get('state');
      const rows = d.rows.filter((r) => `${r.name} ${r.code}`.toLowerCase().includes(s) && (!st || r.cells.some((c) => c.state === st)));
      return json({ ...d, total: rows.length, rows: rows.slice(num(q.get('offset'), 0), num(q.get('offset'), 0) + num(q.get('limit'), 100)) });
    }
    if (path === '/api/slicing/review') {
      const d = raw('/api/slicing/review?limit=48&offset=0&problems='), s = (q.get('q') || '').toLowerCase(), pr = q.get('problems'), pid = q.get('profile_id');
      const items = d.items.filter((i) => `${i.name} ${i.code}`.toLowerCase().includes(s) && (!pid || String(i.profile_id) === pid) && (pr === 'none' ? !i.problems.length : pr === 'some' ? i.problems.length : true));
      return json({ ...d, total: items.length, items: items.slice(num(q.get('offset'), 0), num(q.get('offset'), 0) + num(q.get('limit'), 48)) });
    }
    if ((m = path.match(new RegExp(`^${E}/archives/(9\\d{5})(?:/(thumbnail|timelapse))?$`)))) { // a recorded print of the real farm
      const x = films().find((y) => y.id === Number(m[1])); if (!x) return json({ detail: 'not found' }, 404);
      return m[2] ? { status: 200, headers: { 'content-type': m[2] === 'timelapse' ? 'video/mp4' : 'image/jpeg' }, blob: `timelapse-${x.id}.${m[2] === 'timelapse' ? 'mp4' : 'jpg'}` } : json(x);
    }
    if (path === '/api/reports/prints') return json(prints(num(q.get('days'), 30), now));
    if (path === '/api/reports/orders') return json(sells(num(q.get('days'), 30), q.get('by') || 'tag', now));
    if (path === `${E}/archives/`) return json([...films(), ...raw(`${E}/archives/?limit=500`)].slice(num(q.get('offset'), 0), num(q.get('offset'), 0) + num(q.get('limit'), 60)));
    if (path === `${E}/print-log/`) {
      const d = raw(`${E}/print-log/?limit=500`), from = q.get('date_from'), to = q.get('date_to');
      const items = d.items.filter((i) => (!from || i.completed_at >= from.slice(0, 19)) && (!to || i.completed_at < to.slice(0, 19)) && (!q.get('status') || i.status === q.get('status')) && (!q.get('printer_id') || String(i.printer_id) === q.get('printer_id')));
      return json({ ...d, total: items.length, items: items.slice(num(q.get('offset'), 0), num(q.get('offset'), 0) + num(q.get('limit'), 50)) });
    }
    if (path === '/api/sources/status') return json({ ...raw(path), start: 'thingiverse', printables: { ...raw(path)?.printables, by_hand: true, search_page: 'https://www.printables.com/search/models?q=' }, makerworld: { ...raw(path)?.makerworld, connected: false, by_hand: true, search_page: 'https://makerworld.com/en/search/models?keyword=' }, thingiverse: { ...raw(path)?.thingiverse, connected: true } });
    if (path === '/api/sources/search') {
      if (['printables', 'makerworld'].includes(q.get('platform'))) return json({ total: 0, offset: 0, next_offset: 0, items: [], by_hand: true });
      const s = (q.get('q') || '').toLowerCase(), lic = q.get('licenses') || 'sellable', site = SITES[q.get('platform')] || 'this site';
      const items = data.found.filter((x) => (lic === 'any' ? true : lic === 'personal' ? !x.sellable : lic === 'sellable' ? x.sellable : x.license === lic) && `${x.title} ${x.creator}`.toLowerCase().includes(s));
      return json({ total: items.length, offset: 0, next_offset: items.length, items: num(q.get('offset'), 0) ? [] : items, note: q.get('platform') === 'thingiverse' ? 'Thingiverse is not answering the demo right now, so these are example models.'
        : `Only example models here: the demo doesn't search ${site}. The Thingiverse tab searches for real, and your own OpenPrintHQ searches Creality Cloud too.` });
    }
    if (/^\/api\/sources\/(preview|plan)$/.test(path) || /\/makerworld\/preview$/.test(path)) return refuse('upload');
    if (/\/lookup$/.test(path)) return json({ detail: 'not found' }, 404);
    if ((m = path.match(/^\/api\/models\/(\d+)\/order-price$/))) { const d = raw(`${path}?quantity=1`), k = Math.max(1, num(q.get('quantity'), 1)); return d ? json(scaled(d, k)) : null; }
    if (path === '/api/machines/v1') return json(machines());
    if (path === `${M}/desktop/computers`) return json(computers());
    if (path === `${M}/desktop/codes`) return json({ codes: [] });
    if (path === `${M}/devices`) return json({ choices: ['view', 'act', 'all'], devices: [] });
    if (path.startsWith(`${M}/desktop/signin/`)) return json({ detail: 'In your own hub, the desktop app opens this page to be allowed in. There is no computer to connect in the demo.' }, 404);
    if ((m = path.match(new RegExp(`^${E}/printers/(\\d+)/auto-clear$`)))) { const bambu = ['bambu'].includes(data.recorded.printers.find((p) => p.n === Number(m[1]))?.connection_type); return json(bambu ? AUTO_CLEAR : { ...AUTO_CLEAR, choices: [], kept_out: [] }); }
    if (path === `${F}/filaments/slots`) return json({ filaments: SLOT_FILAMENTS });
    if (/^\/api\/products\/\d+\/shelf$/.test(path)) return json(raw(path) || shelf(path));
    if (path === '/api/alerts') { const d = raw(`/api/alerts?state=${q.get('state') || 'open'}`), list = d?.alerts || []; if (d) return json({ ...d, alerts: list.slice(0, Number(q.get('limit')) || list.length) }); }

    const v = raw(key);
    if (v !== undefined) return json(v);
    const b = data.answers[key];
    if (b?.blob) return { status: 200, headers: { 'content-type': b.type, ...(b.name ? { 'content-disposition': `attachment; filename="${b.name}"` } : {}) }, blob: b.blob };
    // an answer recorded without this query is near enough for reading
    if (url.search && raw(path) !== undefined) return json(raw(path));
    return null;
  }
  /** The real farm's timelapses the owner chose to show (demo/publish.sh adds them), as rows of its print history. */
  function films() {
    if (A.has('films')) return A.get('films');
    const like = raw(`${E}/archives/?limit=500`)[0];
    const list = (data.timelapses || []).map((x) => ({ ...like, id: x.id, printer_id: x.printer, project_id: null, project_name: null, print_name: x.name, filename: x.name, file_path: '', designer: x.designer || null, external_url: x.link || null, plate_id: 1, status: 'completed', timelapse_path: `timelapse-${x.id}.mp4`, thumbnail_path: `timelapse-${x.id}.jpg`, timelapse_count: 1,
      print_time_seconds: x.minutes ? x.minutes * 60 : null, actual_time_seconds: null, time_accuracy: null, filament_used_grams: null, filament_type: null, filament_color: null, layer_height: null, total_layers: null, cost: null, energy_kwh: null, energy_cost: null, quantity: 1, is_favorite: false, started_at: x.at, completed_at: x.at, created_at: x.at, last_run_at: x.at }));
    A.set('films', JSON.parse(shiftDates(JSON.stringify(list), shift))); return A.get('films');
  }
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const categoryId = (name) => (raw('/api/categories') || []).find((c) => c.name === name)?.id;
  const models = () => raw('/api/models?page=1&per=60&sort=recent').items;
  function scaled(d, k) { const o = clone(d); for (const f of ['total', 'subtotal', 'price', 'amount']) if (typeof o[f] === 'number') o[f] = Math.round(o[f] * k * 100) / 100; if ('quantity' in o) o.quantity = k; return o; }

  // ---- this visitor's own changes: a short list of small ones, kept in their browser until the next reset ----
  const SIMPLE = ['favorite', 'status', 'name', 'summary', 'description', 'notes', 'price', 'sale_price', 'short_description', 'target_buffer', 'stock_cap', 'title', 'priority', 'quantity_acquired', 'quantity_needed', 'due_date', 'color'];
  const small = (b, allow = SIMPLE) => Object.fromEntries(Object.entries(b && typeof b === 'object' ? b : {}).filter(([k, v]) => allow.includes(k) && (v === null || ['string', 'number', 'boolean'].includes(typeof v)) && String(v).length <= 2000));
  /** Reports, Finished prints: from the example farm's own print history. A few carry tags, and a visitor can put more on. */
  const tagged = () => { if (!A.has('demo:tags')) A.set('demo:tags', { 1: ['Market day'], 3: ['Market day'], 6: ['Test'] }); return A.get('demo:tags'); };
  function prints(days, now) {
    const r1 = (v) => Math.round(v * 10) / 10, colors = {}, sums = {}, since = now - days * 86400e3, OVER = ['completed', 'failed', 'cancelled'];
    const rows = raw(`${E}/archives/?limit=500`).filter((a) => OVER.includes(a.status) && a.completed_at && Date.parse(a.completed_at + 'Z') >= since).map((a) => {
      const g = a.filament_used_grams || 0, hours = (a.actual_time_seconds || a.print_time_seconds || 0) / 3600, type = (a.filament_type || 'PLA').split(',')[0].trim(), color = (a.filament_color || '808080').split(',')[0].trim().replace('#', ''), tags = tagged()[a.id] || [];
      const c = (colors[type + color] ||= { type, color, name: null, jobs: 0, g: 0, failed_g: 0, cost: 0 });
      c.jobs++; c.g = r1(c.g + g); c.cost = Math.round((c.cost + g * 0.02) * 100) / 100; if (a.status !== 'completed') c.failed_g = r1(c.failed_g + g);
      for (const t of tags) { const x = (sums[t] ||= { tag: t, jobs: 0, ok: 0, g: 0, hours: 0, cost: 0 }); x.jobs++; x.ok += a.status === 'completed'; x.g = r1(x.g + g); x.hours = r1(x.hours + hours); x.cost = Math.round((x.cost + (a.cost || 0)) * 100) / 100; }
      return { id: a.id, name: a.print_name || a.filename, status: a.status, printer: NAMES[a.printer_id] || null, model_id: null, model: null, at: a.completed_at + 'Z', hours: Math.round(hours * 100) / 100, g, measured: true, cost: a.cost || 0, orders: [], tags, filaments: [{ type, color, name: null, g }] };
    }).sort((x, y) => (x.at < y.at ? 1 : -1));
    return { days, prints: rows, more: 0, colors: Object.values(colors).sort((x, y) => y.g - x.g), tags: Object.values(sums).sort((x, y) => y.jobs - x.jobs) };
  }
  /** Reports: units ordered per tag, category or color, by day, week or month (UTC here). */
  function sells(days, by, now) {
    const DAY = 86400e3, iso = (t) => new Date(t).toISOString().slice(0, 10), step = days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
    const start = (t) => { const d = new Date(iso(t)); if (step === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); if (step === 'month') d.setUTCDate(1); return iso(d); };
    const columns = [...new Set(Array.from({ length: days }, (_, i) => start(now - (days - 1 - i) * DAY)))], cells = {};
    let total = 0, orders = 0, without = 0;
    for (const o of raw('/api/orders')) {
      const i = columns.indexOf(start(Date.parse(`${o.placed_at.slice(0, 19)}Z`)));
      if (i < 0 || !['processing', 'completed', 'on-hold'].includes(o.status)) continue;
      orders++;
      for (const l of o.lines) {
        const m = raw(`/api/models/${l.model_id}`), words = by === 'tag' ? m?.tags || [] : [by === 'category' ? m?.category : l.variant_id && l.name.split(' - ')[1]].filter(Boolean);
        total += l.qty; if (!words.length) without += l.qty;
        for (const w of words) (cells[w] ||= columns.map(() => 0))[i] += l.qty;
      }
    }
    const rows = Object.entries(cells).map(([name, c]) => ({ name, cells: c, units: c.reduce((x, y) => x + y, 0) })).sort((x, y) => y.units - x.units || x.name.localeCompare(y.name));
    return { days, by, step, columns, rows: rows.slice(0, 15), more: Math.max(0, rows.length - 15), total, orders, without };
  }
  /** Orders: every SKU of the example shop, and another SKU for some of its products. */
  const skuList = () => models().flatMap((x) => { const p = raw(`/api/models/${x.id}`)?.product; return p ? [{ sku: p.sku, title: p.title, color: null, product_id: p.id, variant_id: null }] : []; });
  function aliasRow(b, id) {
    const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : ''), sku = text(b?.sku, 80), all = skuList();
    const items = (Array.isArray(b?.items) ? b.items : []).slice(0, 10).map((i) => ({ ...all.find((x) => x.sku === i?.sku), qty: Math.max(1, Math.min(500, Number(i?.qty) || 1)) })).filter((i) => i.sku);
    return sku && items.length ? { id, sku, note: text(b?.note, 300) || null, items } : null;
  }
  const made = [];             // tags a visitor made
  const WRITES = [
    ['POST', /^\/api\/farm\/jobs\/tags$/, (_, b) => { const t = tagged(), clean = (l) => (Array.isArray(l) ? l : []).filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 40)).filter(Boolean).slice(0, 12), off = clean(b?.remove).map((x) => x.toLowerCase()), ids = (Array.isArray(b?.jobs) ? b.jobs : []).slice(0, 500).map(Number).filter(Number.isInteger); for (const id of ids) t[id] = [...new Set([...(t[id] || []).filter((x) => !off.includes(x.toLowerCase())), ...clean(b?.add)])]; return { changed: ids.length }; }],
    ['PATCH', /^\/api\/models\/(\d+)$/, (id, b) => { const c = small(b), d = raw(`/api/models/${id}`), card = models().find((x) => x.id === id); if (!d) return null; Object.assign(d, c); if (card) for (const k of ['favorite', 'status', 'name']) if (k in c) card[k] = c[k]; return d; }],
    ['PATCH', /^\/api\/products\/(\d+)$/, (id, b) => { for (const x of models()) { const d = raw(`/api/models/${x.id}`); if (d?.product?.id === id) { Object.assign(d.product, small(b)); if ('price' in b) x.price = d.price = d.product.price; return d.product; } } return null; }],
    ['PATCH', /^\/api\/inventory\/parts\/(\d+)$/, (id, b) => { const x = (raw('/api/inventory/parts') || []).find((y) => y.id === id), n = Number(b?.minimum_stock); if (!x || !(n >= 0)) return null; x.minimum_stock = n; return { id, minimum_stock: n }; }],
    ['DELETE', /^\/api\/models\/(\d+)$/, (id) => { const x = models().find((y) => y.id === id), d = raw(`/api/models/${id}`); if (!x) return null; x.status = d.status = 'archived'; return { ok: true, status: 'archived' }; }],
    ['POST', /^\/api\/models\/(\d+)\/restore$/, (id) => { const x = models().find((y) => y.id === id), d = raw(`/api/models/${id}`); if (!x) return null; x.status = d.status = 'ready'; return d; }],
    ['POST', /^\/api\/alerts\/(\d+)\/(dismiss|fixed)$/, (id, b, how) => { const o = raw('/api/alerts?state=open'), list = o.alerts || o.items || o, i = list.findIndex((a) => a.id === id); if (i < 0) return { ok: true }; const [a] = list.splice(i, 1); a.state = how === 'fixed' ? 'fixed' : 'dismissed'; a.closed_by = 'Demo visitor'; const c = raw('/api/alerts?state=closed'), cl = c.alerts || c.items || c; cl.unshift(a); if (typeof o.open === 'number') o.open -= 1; const st = raw('/api/stats'); st.alerts_open = list.length; const one = raw(`/api/alerts/${id}`); if (one) one.state = a.state; return { ok: true, ...a }; }],
    ['POST', /^\/api\/maintenance\/tasks\/(\d+)\/(done|dismiss)$/, (id, b, how, now) => { const d = raw('/api/maintenance'), i = d.open.findIndex((t) => t.id === id); if (i < 0) return { ok: true }; const [t] = d.open.splice(i, 1); Object.assign(t, { state: how === 'done' ? 'done' : 'dismissed', done_at: new Date(now).toISOString(), done_by: 'Demo visitor' }); d.recent.unshift(t); return t; }],
    ['POST', /^\/api\/slice-results\/(\d+)\/(approve|reject)$/, (id, b, how) => { const r = raw('/api/slicing/review?limit=48&offset=0&problems='), i = r.items.findIndex((x) => x.id === id); if (i >= 0) { r.items.splice(i, 1); r.total -= 1; } const g = raw('/api/slicing/grid?limit=100&offset=0&q=&state='); for (const row of g.rows) for (const c of row.cells) if (c.id === id) { c.state = how === 'approve' ? 'approved' : 'none'; } return { ok: true, id, state: how === 'approve' ? 'approved' : 'none' }; }],
    ['PUT', /^\/api\/me\/prefs$/, (_, b) => { const me = raw('/api/me'); Object.assign(me.prefs, small(b, ['reduce_transparency'])); if (b?.text_scale >= 0.85 && b.text_scale <= 1.5) me.prefs.text_scale = +b.text_scale; if (Array.isArray(b?.a11y)) me.prefs.a11y = AIDS.filter((k) => b.a11y.includes(k)); for (const k of ['accent', 'tint']) if (typeof b?.[k] === 'string') me.prefs[k] = COLORS(b)[k] || ''; for (const t of ['queue', 'spools', 'files']) if (Array.isArray(b?.tables?.[t])) me.prefs.tables = { ...me.prefs.tables, [t]: b.tables[t].slice(0, 4).map((o) => ({ by: String(o?.by).slice(0, 20), down: !!o?.down })) }; if (Array.isArray(b?.hidden_pages)) me.prefs.hidden_pages = b.hidden_pages.filter((x) => typeof x === 'string' && x !== 'farm' && x !== 'settings').slice(0, 100).map((x) => x.slice(0, 60)); return { saved: true, prefs: me.prefs }; }],
    ['PUT', /^\/apps\/farm\/api\/engine\/api\/v1\/library\/files\/(\d+)$/, (id, b) => { const f = raw(`${E}/library/files`).find((x) => x.id === id); if (!f) return null; if (typeof b?.notes === 'string') { f.notes = b.notes.slice(0, 1000); f.has_notes = !!f.notes; } if (typeof b?.external_url === 'string') f.external_url = /^https?:/.test(b.external_url) ? b.external_url.slice(0, 300) : null; return f; }],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/library\/tags$/, (_, b, x, now) => { const name = String(b?.name || '').trim().slice(0, 64), t = { id: now % 1e9, name }; made.push(t); return t; }],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/library\/tags\/bulk-assign$/, (_, b) => { const files = raw(`${E}/library/files`), all = [...made, ...files.flatMap((f) => f.tags || [])], want = (b?.tag_ids || []).slice(0, 50).map((id) => all.find((t) => t.id === id)).filter(Boolean), on = files.filter((f) => (b?.file_ids || []).includes(f.id)); for (const f of on) f.tags = b.action === 'add' ? [...(f.tags || []), ...want.filter((t) => !(f.tags || []).some((x) => x.id === t.id))] : b.action === 'remove' ? (f.tags || []).filter((t) => !want.includes(t)) : want; return { files_updated: on.length, associations_added: want.length, associations_removed: 0 }; }],
    ['POST', /^\/api\/sku-aliases$/, (_, b) => { const l = raw('/api/sku-aliases') || [], row = aliasRow(b, 1 + Math.max(0, ...l.map((x) => x.id))); if (!row || l.length >= 40) return null; A.set('/api/sku-aliases', [...l, row]); return { ...row, orders_fixed: 0 }; }],
    ['PUT', /^\/api\/sku-aliases\/(\d+)$/, (id, b) => { const l = raw('/api/sku-aliases') || [], row = aliasRow(b, id); if (!row || !l.some((x) => x.id === id)) return null; A.set('/api/sku-aliases', l.map((x) => (x.id === id ? row : x))); return { ...row, orders_fixed: 0 }; }],
    ['DELETE', /^\/api\/sku-aliases\/(\d+)$/, (id) => { A.set('/api/sku-aliases', (raw('/api/sku-aliases') || []).filter((x) => x.id !== id)); return { ok: true }; }],
    ['PUT', /^\/api\/products\/(\d+)\/shelf$/, (id, b) => { const k = `/api/products/${id}/shelf`, d = raw(k) || shelf(k); for (const c of b?.rows || []) { const r = d.rows.find((x) => x.variant_id === (c.variant_id ?? null)); if (!r) continue; if (c.count != null) r.count = c.count; if (c.minimum != null) r.minimum = c.minimum; r.coming = Math.max(0, r.minimum - r.count); } A.set(k, d); return d; }],
    ['PUT', /^\/api\/order-steps()$/, (_, b) => { const seen = new Set(steps().map((x) => x.id)); const l = (b?.steps || []).slice(0, 8).map((x, i) => ({ id: seen.has(x?.id) ? x.id : `s${i}-${String(x?.name).length}`, name: String(x?.name || '').trim().slice(0, 60) })).filter((x) => x.name); A.set('/api/order-steps', l); return l; }],
    ['POST', /^\/api\/orders\/(\d+)\/steps\/([\w-]+)$/, (id, b, step, now) => { const o = raw('/api/orders').find((x) => x.id === id); if (!o || !steps().some((x) => x.id === step)) return null; o.done = { ...o.done }; if (b?.done === false) delete o.done[step]; else o.done[step] = { by: 'Demo visitor', at: new Date(now).toISOString() }; return { steps: orderSteps(o) }; }],
    ['PUT', /^\/api\/orders\/(\d+)\/problem$/, (id, b) => { const o = raw('/api/orders').find((x) => x.id === id); if (!o) return null; o.problem = String(b?.text || '').trim().slice(0, 300) || null; return { problem: o.problem }; }],
    ['PUT', /^\/api\/orders\/(\d+)\/due$/, (id, b) => { const o = raw('/api/orders').find((x) => x.id === id); if (!o) return null; o.due_at = b?.due_at || null; return { due_at: o.due_at }; }],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/reorder$/, (_, b) => { const q = raw(`${E}/queue/`), at = new Map((b?.items || []).slice(0, 200).map((x) => [Number(x.id), Number(x.position)])); for (const i of q) if (at.has(i.id)) i.position = at.get(i.id); q.sort((x, y) => (x.status === 'printing' ? 0 : 1) - (y.status === 'printing' ? 0 : 1) || x.position - y.position); return { message: 'ok' }; }],
    ['PATCH', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/(\d+)$/, (id, b) => { const i = raw(`${E}/queue/`).find((x) => x.id === id); if (!i || i.status === 'printing') return null; const p = num(b?.printer_id, null); if (NAMES[p]) Object.assign(i, { printer_id: p, printer_name: NAMES[p], target_model: null, target_group_id: null, target_group_name: null }); if (typeof b?.priority === 'number') i.priority = Math.max(0, Math.min(100, b.priority)); if (typeof b?.note === 'string') i.note = b.note.slice(0, 1000); if (typeof b?.max_retries === 'number') i.max_retries = Math.max(0, Math.min(10, b.max_retries)); if (b && 'match_level' in b) i.match_level = b.match_level && String(b.match_level).slice(0, 20); if (typeof b?.auto_off_after === 'boolean') i.auto_off_after = b.auto_off_after; if (Array.isArray(b?.skip_objects)) i.skip_objects = b.skip_objects.map(Number).filter((x) => x >= 1 && x <= 3).slice(0, 2); return i; }],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/batches$/, (_, b) => { const name = String(b?.name || '').trim().slice(0, 255), ids = new Set((b?.item_ids || []).map(Number)), q = raw(`${E}/queue/`), of = q.filter((x) => ids.has(x.id) && x.status !== 'printing'); if (!name || !of.length) return null; const id = 1 + Math.max(0, ...q.map((x) => x.batch_id || 0)); for (const x of of) Object.assign(x, { batch_id: id, batch_name: name }); return { id, name }; }],
    ['PATCH', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/batches\/(\d+)$/, (id, b) => { const name = String(b?.name || '').trim().slice(0, 255), of = raw(`${E}/queue/`).filter((x) => x.batch_id === id); if (!name || !of.length) return null; for (const x of of) x.batch_name = name; return { id, name }; }],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/inventory\/spools()\/bulk-(update|archive|restore|delete)$/, (_, b, how, now) => changeSpools(b?.ids, how || 'update', b?.update, now)],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/inventory\/spools()(\/bulk)?$/, (_, b, many, now) => addSpools(many ? b?.spool : b, many ? num(b?.quantity, 1) : 1, !!many, now)],
    ['PATCH', /^\/apps\/farm\/api\/engine\/api\/v1\/inventory\/spools\/(\d+)$/, (id, b, _, now) => { const r = changeSpools([id], 'update', b, now); return r === 'printer' ? r : r?.spools?.[0] ?? null; }],
    ['PUT', /^\/api\/farm\/settings$/, (_, b) => { if (Object.keys(b || {}).some((k) => !['spool_archive', 'spool_archive_g'].includes(k))) return 'account'; const d = raw('/api/farm/settings'); if (typeof b?.spool_archive === 'boolean') d.spool_archive = b.spool_archive; if (b?.spool_archive_g >= 0 && b.spool_archive_g <= 200) d.spool_archive_g = +b.spool_archive_g; return { spool_archive: false, spool_archive_g: 5, ...d }; }],
    ['PUT', /^\/apps\/farm\/api\/engine\/api\/v1\/filament-matching\/settings$/, (_, b) => { const d = raw(`${E}/filament-matching/settings`); if (d.levels.includes(b?.level)) d.level = b.level; if (b?.material_groups && typeof b.material_groups === 'object') d.material_groups = Object.fromEntries(Object.entries(b.material_groups).slice(0, 100).map(([x, y]) => [x.slice(0, 40), String(y).slice(0, 40)])); return d; }],
    ['DELETE', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/(\d+)$/, (id) => dropJob(id)],
    ['POST', /^\/apps\/farm\/api\/engine\/api\/v1\/queue\/(\d+)\/cancel$/, (id) => dropJob(id)],
    ['PATCH', /^\/apps\/farm\/api\/engine\/api\/v1\/projects\/(\d+)$/, (id, b) => { const c = small(b), d = raw(`${E}/projects/${id}`), l = raw(`${E}/projects/`).find((x) => x.id === id); if (!d) return null; Object.assign(d, c); if (l) Object.assign(l, c); return d; }],
    ['PATCH', /^\/apps\/farm\/api\/engine\/api\/v1\/projects\/(\d+)\/bom\/(\d+)$/, (id, b, item) => { const x = (raw(`${E}/projects/${id}/bom`) || []).find((y) => y.id === Number(item)); if (!x) return null; Object.assign(x, small(b)); if ('quantity_acquired' in x && 'is_complete' in x) x.is_complete = x.quantity_acquired >= x.quantity_needed; return x; }]
  ];
  const SPOOL = ['material', 'subtype', 'color_name', 'rgba', 'brand', 'label_weight', 'core_weight', 'weight_used', 'weight_used_baseline', 'cost_per_kg', 'note', 'storage_location', 'location_id', 'last_dried_at', 'slicer_filament', 'slicer_filament_name'];
  function changeSpools(ids, how, update, now) {
    const all = raw(`${E}/inventory/spools`), want = new Set((Array.isArray(ids) ? ids : []).slice(0, 500).map(Number)), of = all.filter((x) => want.has(x.id));
    if (!of.length) return [...want].some((id) => id > 9000 && id < 10_000) ? 'printer' : null; // a spool that is in a real printer
    if (how === 'delete') A.set(`${E}/inventory/spools`, all.filter((x) => !want.has(x.id)));
    else for (const x of of) Object.assign(x, how === 'update' ? small(update, SPOOL) : { archived_at: how === 'archive' ? new Date(now).toISOString() : null });
    return { spools: of, updated: of.length, archived: of.length, restored: of.length, deleted: of.length, not_found: [] };
  }
  function addSpools(body, count, many, now) {
    const all = raw(`${E}/inventory/spools`), c = small(body, SPOOL);
    if (!c.material || count < 1 || count > 100) return null;
    const blank = Object.fromEntries(Object.keys(all[0]).map((k) => [k, null])), first = 1 + Math.max(...all.map((x) => x.id));
    const made = Array.from({ length: count }, (_, i) => ({ ...blank, label_weight: 1000, core_weight: 250, weight_used: 0, ...c, id: first + i, created_at: new Date(now).toISOString() }));
    all.push(...made);
    return many ? made : made[0];
  }
  function dropJob(id) {
    const q = raw(`${E}/queue/`), i = q.findIndex((x) => x.id === id);
    if (i < 0) return null;
    if (q[i].status === 'printing') return 'printer';
    q.splice(i, 1);
    const f = raw('/api/farm'); f.queue = f.queue.filter((x) => x.external_id !== String(id));
    return { message: 'ok' };
  }

  function write(method, path, body, now) {
    for (const [m, re, fn] of WRITES) {
      const hit = m === method && path.match(re);
      if (!hit) continue;
      const out = fn(Number(hit[1]), body, hit[2], now);
      if (typeof out === 'string' && REFUSALS[out]) return refuse(out);
      if (out === null) return json({ detail: 'not found' }, 404);
      return json(out);
    }
    return null;
  }

  return {
    get ops() { return ops; },
    get epoch() { return epoch; },
    /** Puts back what this visitor changed since the last reset; changes from before it are dropped. */
    restore(saved, now) {
      reset(now);
      if (!saved || saved.epoch !== epoch) return;
      for (const o of (saved.ops || []).slice(0, 500)) { try { if (write(o.m, o.p, o.b, now)?.status === 200) ops.push(o); } catch { /* an old change that no longer fits */ } }
    },
    handle({ method = 'GET', url, body = null }, { now = Date.now(), feed = null } = {}) {
      if (epoch !== epochOf(now)) reset(now);
      const u = new URL(url, 'http://demo');
      const head = method === 'HEAD';
      if (method === 'GET' || head) {
        const r = read(u, now, feed);
        if (r) { if (LIVE.test(u.pathname)) r.headers = { ...r.headers, 'x-ophq-live': feed?.state && now - feed.at < 90_000 ? '1' : '0' }; return r; }
        return json({ detail: 'Not in the demo' }, 404);
      }
      let b = null;
      try { b = typeof body === 'string' && body.length < 20000 ? JSON.parse(body) : null; } catch { b = null; }
      const done = write(method, u.pathname, b, now);
      if (done) { if (done.status === 200) { ops.push({ m: method, p: u.pathname, b }); if (ops.length > 500) ops.shift(); } return done; }
      return refuse(refusal(u.pathname));
    }
  };
}

// What a label's preview and file are here: the hub draws the real ones.
const LABEL = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300" viewBox="0 0 500 300"><rect width="500" height="300" fill="#fff"/><rect x="20" y="20" width="200" height="200" fill="none" stroke="#111" stroke-width="6"/><text x="120" y="130" text-anchor="middle" font-family="sans-serif" font-size="24">QR code</text><text x="245" y="60" font-family="sans-serif" font-size="30">Example label</text><text x="245" y="100" font-family="sans-serif" font-size="20">Your own hub draws</text><text x="245" y="128" font-family="sans-serif" font-size="20">the real one.</text></svg>';
// Two short lines: a phone shows only the middle of it, behind the printer page.
const sign = (words, line, color) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><rect width="960" height="540" fill="#1c262f"/><g fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"><rect x="360" y="115" width="170" height="120" rx="16"/><path d="M530 160l70-35v100l-70-35${line}"/></g><g text-anchor="middle" font-family="sans-serif" font-size="56" fill="#a9bac7"><text x="480" y="335">Camera</text><text x="480" y="400">${words}</text></g></svg>`;
const CAMERA_OFF = sign('off', 'M345 100l270 150', '#5f7383'), CAMERA_STARTING = sign('starting', '', '#8fb3cc');
/** The drawing shown where a camera picture goes when there is none: kind 'starting' or 'off'. */
export const cameraSign = (kind, n) => ({ status: 200, headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }, body: kind === 'off' ? CAMERA_OFF : CAMERA_STARTING, sign: kind, n });
