// What leaves the home network for the public demo, and nothing else: an allowlist, field by field. Everything
// the farm answers that is not named here (serial numbers, addresses, access codes, tag ids, account names, file
// paths, costs, print records) is dropped before anything is sent. test/clean.test.mjs holds this to it.
// SPDX-License-Identifier: AGPL-3.0-or-later

const num = (v, lo = -1e9, hi = 1e9) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);
const text = (v, max = 120) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) || null : null);
const word = (v, max = 40) => (typeof v === 'string' && new RegExp(`^[\\w .+()/-]{0,${max}}$`).test(v) ? v : null);
const color = (v) => (typeof v === 'string' && /^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v : null);
const pick = (o, spec) => Object.fromEntries(Object.entries(spec).map(([k, f]) => [k, f(o?.[k])]));
const list = (v, f, max = 40) => (Array.isArray(v) ? v.slice(0, max).map(f) : []);
const map = (v, f, max = 20) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([k]) => /^-?\d{1,4}$/.test(k)).slice(0, max).map(([k, x]) => [k, f(x)])) : {});

/** A print's or a printer's name, with anything that looks like a path, an address or a host name taken out. */
export function safeName(v, fallback = null) {
  let s = text(v, 200);
  if (!s) return fallback;
  s = s.split(/[\\/]/).pop();                                             // a path: its last part
  const L = '(?<![A-Za-z0-9])', R = '(?![A-Za-z0-9])', all = (r, f = 'gi') => new RegExp(L + r + R, f); // an underscore ends a word too
  s = s.replace(all('[A-Za-z0-9.+-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+'), '')                     // an email address
    .replace(all('\\d{1,3}(\\.\\d{1,3}){3}(:\\d+)?'), '')                                         // an IPv4 address
    .replace(all('([0-9a-f]{2}[:-]){5}[0-9a-f]{2}'), '')                                          // a MAC address
    .replace(all('[0-9a-f]{0,4}(:[0-9a-f]{0,4}){3,7}'), '')                                       // an IPv6 address
    .replace(all('(?=(?:[A-Z]*\\d){8})\\d{2}[0-9A-Z]{13}'), '')                   // a printer's serial number
    .replace(all('([a-z0-9-]+\\.)+(lan|local|home|internal|arpa|org|net|com|us|io|dev|app|me|co|cloud|xyz|info|biz)'), (h) => h.split('.')[0]); // a host name: its first part
  s = s.replace(/\.(gcode\.3mf|3mf|gcode|bgcode|stl|step)$/i, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 120) || fallback;
}

const TEMPS = /^(bed|chamber|nozzle(_\d)?|tool\d)(_target|_heating)?$/;
const temperatures = (t) => Object.fromEntries(Object.entries(t || {}).filter(([k]) => TEMPS.test(k))
  .map(([k, v]) => [k, k.endsWith('_heating') ? bool(v) : num(v, -50, 600)]));

const tray = (t) => pick(t, {
  id: (v) => num(v, 0, 255), tray_color: color, tray_type: (v) => word(v, 20), tray_sub_brands: (v) => word(v, 40),
  tray_info_idx: (v) => (/^GF[A-Z]\d\d$/.test(v || '') ? v : null),      // Bambu's public filament codes; never a user preset's id
  remain: (v) => num(v, -1, 100), nozzle_temp_min: (v) => num(v, 0, 500), nozzle_temp_max: (v) => num(v, 0, 500),
  state: (v) => num(v, 0, 4096), exists: bool
});

export const BUSY = /RUNNING|PRINT|PAUSE|PREPARE|HEAT|SLICING/i;

/** One printer's live status. A print's name and picture are only for the print under way: a finished one's stay home. */
export function cleanStatus(s) {
  const busy = !!s?.connected && BUSY.test(s.state || '');
  return {
    ...pick(s, {
      connected: bool, state: (v) => word(v, 24), progress: (v) => num(v, 0, 100), remaining_time: (v) => num(v, 0, 1e6),
      layer_num: (v) => num(v, 0, 1e6), total_layers: (v) => num(v, 0, 1e6), stg_cur: (v) => num(v, -1, 255), stg_cur_name: (v) => word(v, 60),
      airduct_mode: (v) => num(v, 0, 9), speed_level: (v) => num(v, 0, 9), chamber_light: bool, door_open: bool, active_extruder: (v) => num(v, 0, 9),
      cooling_fan_speed: (v) => num(v, 0, 100), big_fan1_speed: (v) => num(v, 0, 100), big_fan2_speed: (v) => num(v, 0, 100),
      heatbreak_fan_speed: (v) => num(v, 0, 100), left_aux_fan_speed: (v) => num(v, 0, 100), exhaust_fan_present: bool,
      ams_exists: bool, tray_now: (v) => num(v, 0, 255), last_hotend_addr: (v) => num(v, 0, 255), awaiting_plate_clear: bool,
      supports_drying: bool, supports_drying_while_printing: bool, drying_screen_only: bool, supports_chamber_heater: bool, ams_filament_backup: bool
    }),
    subtask_name: busy ? safeName(s.subtask_name || s.current_print) : null,
    has_picture: busy && !!s.cover_url,
    temperatures: temperatures(s?.temperatures),
    ams: list(s?.ams, (a) => ({
      ...pick(a, { id: (v) => num(v, 0, 255), humidity: (v) => num(v, 0, 100), temp: (v) => num(v, -20, 120), is_ams_ht: bool, dry_time: (v) => num(v, 0, 1e5),
        dry_status: (v) => num(v, 0, 99), dry_sub_status: (v) => num(v, 0, 99), dry_target_temp: (v) => num(v, 0, 200), dry_filament: (v) => word(v, 20),
        module_type: (v) => word(v, 10), ams_type: (v) => num(v, 0, 99), dryer_humidity: (v) => num(v, 0, 100), dryer_temp: (v) => num(v, -20, 200) }),
      dryer_slots: list(a?.dryer_slots, (v) => num(v, 0, 32)), tray: list(a?.tray, tray, 16)
    }), 8),
    vt_tray: list(s?.vt_tray, tray, 16),
    nozzles: list(s?.nozzles, (n) => pick(n, { nozzle_type: (v) => word(v, 24), nozzle_diameter: (v) => word(v, 6) }), 8),
    nozzle_rack: list(s?.nozzle_rack, (n) => pick(n, { id: (v) => num(v, 0, 255), nozzle_type: (v) => word(v, 24), nozzle_diameter: (v) => word(v, 6), wear: (v) => num(v, 0, 1e4),
      print_time_s: (v) => num(v, 0, 1e10), stat: (v) => num(v, 0, 1e4), max_temp: (v) => num(v, 0, 1000), filament_color: color, filament_type: (v) => word(v, 20),
      addr_id: (v) => num(v, 0, 255), current_temp: (v) => num(v, -50, 600), target_temp: (v) => num(v, 0, 600), slot_now: (v) => num(v, 0, 255), switch_count: (v) => num(v, 0, 1e9) }), 24),
    ams_extruder_map: map(s?.ams_extruder_map, (v) => num(v, 0, 9)),
    ams_switch_inlet: map(s?.ams_switch_inlet, (v) => word(v, 2)),
    extruder_slots: map(s?.extruder_slots, (v) => pick(v, { ams_id: (x) => num(x, 0, 255), slot_id: (x) => num(x, 0, 255), has_filament: bool })),
    fila_switch: s?.fila_switch ? { ...pick(s.fila_switch, { installed: bool, stat: (v) => num(v, 0, 99), info: (v) => num(v, 0, 99), ready: bool }),
      in_slots: list(s.fila_switch.in_slots, (v) => num(v, -1, 1e5), 4), out_extruders: list(s.fila_switch.out_extruders, (v) => num(v, -1, 9), 4) } : null
  };
}

/** A printer as the demo lists it. Its number is the demo's own (1, 2, 3...), not the farm's. */
export function cleanPrinter(p, n) {
  return { n, name: safeName(p?.name, `Printer ${n}`).replace(/^u1$/i, 'U1'), model: word(p?.model, 40),
    connection_type: ['bambu', 'klipper', 'prusalink', 'octoprint'].includes(p?.connection_type) ? p.connection_type : 'klipper',
    nozzle_count: num(p?.nozzle_count, 1, 16) || 1 };
}

/** The spool in a printer's slot. Which printer and slot, and what the label says; no ids, tags, notes or prices. */
export function cleanSpool(a, s, n) {
  if (!s) return null;
  const label = num(s.label_weight, 1, 20000), used = num(s.weight_used, 0, 20000);
  return { printer: n, ams_id: num(a.ams_id, 0, 255), tray_id: num(a.tray_id, 0, 255), brand: word(s.brand, 40), material: word(s.material, 24), subtype: word(s.subtype, 40),
    color_name: word(s.color_name, 40), rgba: color(s.rgba), label_weight: label, weight_used: used === null || label === null ? used : Math.min(used, label) };
}

const counts = (o, key) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [key(k), num(v, 0, 1e9)]).filter(([k, v]) => k != null && v !== null));

/** The farm's totals (GET /archives/stats): counts, hours, grams and percentages. Money and energy stay home. */
export function cleanStats(st, numberOf) {
  return {
    ...pick(st, { total_prints: (v) => num(v, 0), successful_prints: (v) => num(v, 0), failed_prints: (v) => num(v, 0), cancelled_prints: (v) => num(v, 0),
      total_print_time_hours: (v) => num(v, 0), total_filament_grams: (v) => num(v, 0), average_time_accuracy: (v) => num(v, 0, 1000) }),
    prints_by_filament_type: counts(st?.prints_by_filament_type, (k) => word(k, 24)),
    prints_by_printer: counts(st?.prints_by_printer, numberOf),
    time_accuracy_by_printer: counts(st?.time_accuracy_by_printer, numberOf)
  };
}

/** A JPEG with only what a decoder needs: no EXIF, comments or other metadata segments. null when it is not a JPEG. */
export function bareJpeg(buf) {
  const b = Buffer.from(buf);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i += 1; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) return null;
    const app = m >= 0xe1 && m <= 0xef && m !== 0xee;                     // APP1 to APP15 (EXIF, XMP, ICC...); APP14 says how colour is coded
    if (!app && m !== 0xfe) out.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
    if (m === 0xda) {                                                     // the picture itself, up to its end marker
      const end = b.lastIndexOf(Buffer.from([0xff, 0xd9]));
      if (end < i) return null;
      out.push(b.subarray(i, end + 2));
      return Buffer.concat(out);
    }
  }
  return null;
}
