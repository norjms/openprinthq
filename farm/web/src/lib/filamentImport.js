// Reads a filament's print settings out of the files its maker publishes. Everything happens in the browser: the file
// is not sent anywhere, and what was read is shown before it is saved.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
//   .json                                  a filament profile of Bambu Studio, OrcaSlicer or a slicer made from it
//   .bbsflmt .orca_filament .zip, ...      the same profiles in a ZIP (every slicer of that family has its own ending)
//   .3mf                                   a project: the filaments it was saved with
//   .ini                                   PrusaSlicer or SuperSlicer: one preset, or a bundle with [filament:...]
//   .xml.fdm_material                      Cura
//   .yaml .yml                             OpenPrintTag's database
//   .pdf                                   a data sheet: the numbers its text names (filamentSheet.js)
//
// read(name, bytes) answers { profiles, notes }; a profile is
//   { name, vendor, line, type, printers, nozzles, inherits, settings: { key: value, hf: {...} }, notes, from }
// `line` is the filament without its maker and printer ("PolyLite PLA"). collect() puts the profiles of one filament
// together: what most printers share, and what a printer has of its own.
import { unzipSync, strFromU8 } from 'fflate';

export const ACCEPT = '.json,.bbsflmt,.bbscfg,.orca_filament,.orca_printer,.orca_bundle,.creality_filament,.elegoo_filament,.elegoo_bundle,.zip,.3mf,.ini,.xml,.fdm_material,.yaml,.yml,.pdf';

// Limits for files that come from anywhere.
const MAX_FILE = 40 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const MAX_ENTRY = 4 * 1024 * 1024;
const MAX_TOTAL = 120 * 1024 * 1024;

export class ImportError extends Error {}

/** Everything a file holds. `keys` is the list of settings the hub keeps (Map of key to its definition). */
export async function read(name, bytes, keys) {
  if (bytes.length > MAX_FILE) throw new ImportError(`${name} is larger than 40 MB.`);
  const lower = String(name || '').toLowerCase();
  if (starts(bytes, 'PK\x03\x04')) return readZip(name, bytes, keys);
  if (starts(bytes, '%PDF')) {
    const { readSheet } = await import('./filamentSheet.js');
    return readSheet(name, bytes);
  }
  return readText(name, lower, text(bytes), keys);
}

const starts = (bytes, s) => [...s].every((c, i) => bytes[i] === c.charCodeAt(0));
const text = (bytes) => strFromU8(bytes).replace(/^\uFEFF/, '');

function readText(name, lower, body, keys) {
  const t = body.trimStart();
  if (t.startsWith('{')) {
    let d;
    try { d = JSON.parse(body); } catch { throw new ImportError(`${name} is not a complete JSON file.`); }
    const p = fromJson(d, name, keys);
    if (!p) throw new ImportError(notFilament(d, name));
    return { profiles: [p], notes: [] };
  }
  if (t.startsWith('<') && /fdmmaterial/.test(t.slice(0, 4000))) return { profiles: [fromCura(body, name)], notes: [] };
  if (/\.ya?ml$/.test(lower) || /^uuid: /m.test(t.slice(0, 200))) return { profiles: [fromOpenPrintTag(body, name)], notes: [] };
  if (lower.endsWith('.ini') || /^\s*\[filament:/m.test(body) || /^\s*(first_layer_)?temperature\s*=/m.test(body)) return fromIni(body, name);
  throw new ImportError(`${name} is not a kind of file the hub can read filament settings from.`);
}

function notFilament(d, name) {
  if (d?.type === 'process' || d?.print_settings_id) return `${name} holds print settings (layers, walls, speeds), not a filament.`;
  if (d?.type === 'machine' || d?.printer_settings_id) return `${name} holds a printer, not a filament.`;
  return `${name} has no filament settings in it.`;
}

// ---------- ZIP bundles and 3MF projects ----------

// deep: this ZIP came out of another one, and none is opened inside it.
function readZip(name, bytes, keys, deep = false) {
  let entries = 0, total = 0;
  const wanted = deep ? /\.(json|ini|fdm_material|xml|ya?ml)$/i : /\.(json|ini|fdm_material|xml|ya?ml|bbsflmt|orca_filament|creality_filament|elegoo_filament|zip|3mf)$/i;
  let files;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (++entries > MAX_ENTRIES) throw new ImportError(`${name} has too many files in it.`);
        const take = (wanted.test(f.name) || /(^|\/)project_settings\.config$/.test(f.name)) && f.originalSize <= MAX_ENTRY;
        if (take && (total += f.originalSize) > MAX_TOTAL) throw new ImportError(`${name} is too large when unpacked.`);
        return take;
      }
    });
  } catch (e) {
    throw e instanceof ImportError ? e : new ImportError(`${name} could not be unpacked.`);
  }
  const project = Object.keys(files).find((f) => /(^|\/)project_settings\.config$/.test(f));
  if (project) return fromProject(files[project], name, keys);
  const profiles = [], notes = [];
  let other = 0;
  for (const [path, body] of Object.entries(files)) {
    const file = path.split('/').pop();
    if (!file || file.startsWith('._') || /(^|\/)__MACOSX\//.test(path) || file === 'bundle_structure.json') continue;
    try { profiles.push(...(starts(body, 'PK\x03\x04') ? readZip(file, body, keys, true) : readText(file, file.toLowerCase(), text(body), keys)).profiles); } catch { other += 1; }
  }
  if (!profiles.length) throw new ImportError(`${name} has no filament settings in it.`);
  if (other) notes.push(`${other} other ${other === 1 ? 'file' : 'files'} in it ${other === 1 ? 'was' : 'were'} left out: print or printer settings.`);
  return { profiles, notes };
}

// A project keeps one list per setting, an entry per filament; with high-flow nozzles in play a filament has several,
// and filament_self_index says whose each is.
function fromProject(body, name, keys) {
  let d;
  try { d = JSON.parse(text(body)); } catch { throw new ImportError(`${name} is a project the hub can't read.`); }
  const names = Array.isArray(d.filament_settings_id) ? d.filament_settings_id : [];
  const self = Array.isArray(d.filament_self_index) ? d.filament_self_index.map(Number) : null;
  const seen = new Set(), profiles = [];
  names.forEach((title, i) => {
    if (!title || seen.has(title)) return;
    seen.add(title);
    const one = { name: title };
    for (const k of [...keys.keys(), 'filament_type', 'filament_vendor', 'enable_pressure_advance', 'chamber_temperatures']) {
      const v = d[k];
      if (!Array.isArray(v)) continue;
      if (v.length === names.length) one[k] = [v[i]];
      else if (self && v.length === self.length) one[k] = v.filter((_, at) => self[at] === i + 1);
    }
    const p = fromJson({ ...one, compatible_printers: d.printer_settings_id ? [d.printer_settings_id] : [] }, name, keys);
    if (p) profiles.push(p);
  });
  if (!profiles.length) throw new ImportError(`${name} is a project without filament settings.`);
  return { profiles, notes: [] };
}

// ---------- the Bambu Studio and OrcaSlicer family ----------

const SHAPE = ['nozzle_temperature', 'filament_type', 'filament_flow_ratio', 'filament_max_volumetric_speed', 'hot_plate_temp', 'textured_plate_temp'];

/** One profile, or null when it is no filament's. Values come as text or as lists of text; "nil" is no value. */
export function fromJson(d, from, keys) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  if (d.protocol === 'openspool') return fromRanges({ vendor: d.brand, name: d.type, type: d.type, nozzle: [d.min_temp, d.max_temp], bed: [d.bed_min_temp, d.bed_max_temp] }, from);
  if (d.min_print_temperature !== undefined || d.max_print_temperature !== undefined) return fromOpenDatabase(d, from);
  if ((d.type && d.type !== 'filament') || (!d.filament_settings_id && d.type !== 'filament' && !SHAPE.some((k) => k in d))) return null;
  const list = (k) => (Array.isArray(d[k]) ? d[k] : d[k] === undefined || d[k] === null ? [] : [d[k]]).map((v) => String(v));
  const first = (k) => { const v = list(k)[0]; return v === undefined || v === 'nil' ? '' : v; };
  const settings = {}, hf = {}, notes = [];
  for (const [k, f] of keys) {
    let vals = list(k).filter((v) => v !== 'nil' && v.trim() !== '');
    if (k === 'chamber_temperature' && !vals.length) vals = list('chamber_temperatures').filter((v) => v !== 'nil');
    if (!vals.length) continue;
    if (f.kind === 'code') { if (realCode(vals[0])) settings[k] = vals[0]; continue; }
    settings[k] = number(vals[0]);
    if (f.hf && vals[1] !== undefined && number(vals[1]) !== number(vals[0])) hf[k] = number(vals[1]);
  }
  // A profile that names a pressure advance but leaves it off doesn't use it. No chamber heating is written as 0.
  if (settings.pressure_advance !== undefined && ['0', 'false'].includes(first('enable_pressure_advance') || '0')) delete settings.pressure_advance;
  if (Number(settings.chamber_temperature) === 0) delete settings.chamber_temperature;
  if (Object.keys(hf).length) settings.hf = hf;
  const title = String(d.name || first('filament_settings_id') || from).trim();
  const inherits = typeof d.inherits === 'string' ? d.inherits.trim() : first('inherits');
  const printers = list('compatible_printers').filter(Boolean);
  const { vendor, line } = nameParts(title, first('filament_vendor'));
  return { name: title, vendor, line, type: kindOf(first('filament_type'), line), printers: printers.length ? printers : fromTitle(title),
           nozzles: null, inherits, settings, notes, from };
}

// "nothing but comments" is what the slicers put there themselves.
const realCode = (s) => String(s).split('\n').some((l) => l.trim() && !l.trim().startsWith(';'));

const number = (v) => {
  const s = String(v).trim().replace(/%$/, '');
  return /^-?\d*\.?\d+$/.test(s) ? String(Number(s)) : s;
};

// ---------- names ----------

const MAKERS = ['3DXTECH', '3D-Fuel', 'Amolen', 'Anycubic', 'Atomic Filament', 'AzureFilm', 'Bambu Lab', 'BASF', 'CC3D', 'COEX', 'colorFabb',
  'Creality', 'Duramic', 'Elegoo', 'Eryone', 'eSUN', 'Extrudr', 'Fiberlogy', 'Fillamentum', 'Fishy Filaments', 'Fishy Filament', 'Flashforge', 'Forward AM', 'FormFutura',
  'Fusion Filaments', 'Geeetech', 'Hatchbox', 'IC3D', 'Inland', 'JAYO', 'Kimya', 'Kingroon', 'MatterHackers', 'NinjaTek', 'Numakers',
  'Overture', 'Polymaker', 'Protopasta', 'Prusament', 'Push Plastic', 'Recreus', 'Siraya Tech', 'Snapmaker', 'Spectrum Filaments', 'Spectrum', 'SUNLU',
  'taulman3D', 'Tinmorry', 'Ultrafuse', 'Verbatim', 'Voxelab', 'ZIRO'];
// Lines a maker sells under a name of their own.
const LINES = { PolyLite: 'Polymaker', PolyTerra: 'Polymaker', PolyMax: 'Polymaker', PolyFlex: 'Polymaker', PolyCast: 'Polymaker', PolySonic: 'Polymaker',
  PolySmooth: 'Polymaker', PolySupport: 'Polymaker', PolyMide: 'Polymaker', Panchroma: 'Polymaker', Fiberon: 'Polymaker', Bambu: 'Bambu Lab', NinjaFlex: 'NinjaTek' };
const begins = (s, w) => new RegExp('^' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'i').test(s);

/** "Polymaker PolyLite PLA @BBL X1C 0.4 nozzle" is Polymaker's PolyLite PLA. The maker a file names is taken unless it
 *  is "Generic", or the filament's own name says another. */
export function nameParts(title, said) {
  let line = title.replace(/\s*@.*$/, '').replace(/\s+\d\.\d+\s*(mm)?\s*nozzle$/i, '').replace(/[-_ ]+(P1P|P1S|X1C?|X1E|A1M?|H2[CDS]P?|H3C|P2S)$/i, '').trim() || title;
  let vendor = /^\(?(generic|undefined|unknown|)\)?$/i.test(said || '') ? '' : said.trim();
  const own = MAKERS.find((m) => begins(line, m));
  const known = Object.keys(LINES).find((l) => begins(line, l));
  if (own) vendor = own;
  else if (known) vendor = LINES[known];
  if (vendor && begins(line, vendor)) line = line.slice(vendor.length).replace(/^[\s:_-]+/, '').trim() || line;
  return { vendor, line };
}

const SHORT = { X1C: 'Bambu Lab X1 Carbon', X1: 'Bambu Lab X1', X1E: 'Bambu Lab X1E', P1P: 'Bambu Lab P1P', P1S: 'Bambu Lab P1S', P2S: 'Bambu Lab P2S',
  A1: 'Bambu Lab A1', A1M: 'Bambu Lab A1 mini', A2L: 'Bambu Lab A2L', H2C: 'Bambu Lab H2C', H2D: 'Bambu Lab H2D', H2DP: 'Bambu Lab H2D Pro',
  H2S: 'Bambu Lab H2S', H3C: 'Bambu Lab H3C', X2D: 'Bambu Lab X2D' };
function fromTitle(title) {
  const m = /@\s*(?:BBL\s+)?(.+)$/.exec(title);
  if (!m) return [];
  const [, model, nozzle] = /^(.*?)\s*(?:(\d\.\d+)(?:\s*nozzle)?)?$/.exec(m[1].trim()) || [];
  const full = SHORT[model] || (/^Bambu Lab /.test(model || '') ? model : null);
  return full ? [`${full} ${nozzle || '0.4'} nozzle`] : [];
}

/** "Bambu Lab X1 Carbon 0.4 nozzle" is the 0.4 mm of the Bambu Lab X1 Carbon. */
export function printerOf(preset) {
  const m = /^(.*?)\s*\(?\s*(?:HF)?(\d\.\d+)(?:\s*mm)?\s*nozzle\)?/i.exec(String(preset));
  return m ? { model: m[1].trim(), nozzle: m[2] } : { model: String(preset).trim(), nozzle: '' };
}

const TYPES = [['PLA-CF', /^PLA[- ]?CF/], ['PLA-AERO', /^PLA[- ]?AERO|^LW[- ]?PLA/], ['PLA', /^PLA|^CO?PLA/], ['PETG-CF', /^PETG[- ]?(R?CF|GF)/], ['PCTG', /^PCTG/],
  ['PETG', /^PETG|^PET$|^CPE/], ['PET-CF', /^PET[- ]?(CF|GF)/], ['ABS-GF', /^ABS[- ]?GF/], ['ABS', /^ABS/], ['ASA-CF', /^ASA[- ]?CF/], ['ASA-AERO', /^ASA[- ]?AERO/],
  ['ASA', /^ASA/], ['TPU-AMS', /^TPU[- ]?AMS/], ['TPU', /^TPU|^TPE|^FLEX|^TPC|^PEBA/], ['PPA-CF', /^PPA[- ]?CF|^PPA$/], ['PPA-GF', /^PPA[- ]?GF/], ['PPS-CF', /^PPS[- ]?CF/], ['PPS', /^PPS/],
  ['PP-CF', /^PP[- ]?CF/], ['PP-GF', /^PP[- ]?GF/], ['PP', /^PP/], ['PC', /^PC/], ['PA6-CF', /^PA6[- ]?CF/], ['PA6-GF', /^PA6[- ]?GF/], ['PA-CF', /^PA\d*[- ]?CF/], ['PA-GF', /^PA\d*[- ]?GF/], ['PA', /^PA|^NYLON/],
  ['PE-CF', /^PE[- ]?CF/], ['PE', /^PE$|^HDPE/], ['PHA', /^PHA/], ['EVA', /^EVA/], ['HIPS', /^HIPS/], ['PVA', /^PVA/], ['BVOH', /^BVOH/]];
/** The slicers' name for a kind of filament, or '' when none fits. */
export function kind(said) {
  const s = String(said || '').trim().toUpperCase().replace(/_/g, '-');
  return s ? TYPES.find(([, re]) => re.test(s))?.[0] || '' : '';
}
// "PET" in the file and "PET-CF" in the name: the name says more.
function kindOf(said, title) {
  const a = kind(said), b = kindIn(title);
  return !a || (b.includes('-') && !a.includes('-') && b.slice(0, 2) === a.slice(0, 2)) ? b || a : a;
}
/** The kind named somewhere in a filament's name ("PolyLite PLA Pro"). */
export function kindIn(name) {
  for (const w of String(name || '').replace(/[()/,]/g, ' ').split(/\s+/)) { const k = kind(w); if (k && /[A-Z]{2}/.test(w)) return k; }
  return '';
}

// ---------- PrusaSlicer and SuperSlicer ----------

const PRUSA = {
  first_layer_temperature: 'nozzle_temperature_initial_layer', temperature: 'nozzle_temperature', extrusion_multiplier: 'filament_flow_ratio',
  filament_max_volumetric_speed: 'filament_max_volumetric_speed', filament_density: 'filament_density', filament_diameter: 'filament_diameter',
  filament_cost: 'filament_cost', min_fan_speed: 'fan_min_speed', max_fan_speed: 'fan_max_speed', bridge_fan_speed: 'overhang_fan_speed',
  disable_fan_first_layers: 'close_fan_the_first_x_layers', fan_below_layer_time: 'fan_cooling_layer_time', slowdown_below_layer_time: 'slow_down_layer_time',
  min_print_speed: 'slow_down_min_speed', filament_retract_length: 'filament_retraction_length', filament_retract_speed: 'filament_retraction_speed',
  filament_deretract_speed: 'filament_deretraction_speed', filament_retract_lift: 'filament_z_hop', chamber_temperature: 'chamber_temperature'
};

function fromIni(body, name) {
  const sections = new Map();
  let at = '';
  sections.set('', {});
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim() || /^\s*[#;]/.test(line)) continue;
    const h = /^\s*\[(.+)\]\s*$/.exec(line);
    if (h) { at = h[1]; if (!sections.has(at)) sections.set(at, {}); continue; }
    const eq = line.indexOf('=');
    if (eq > 0) sections.get(at)[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  const filaments = [...sections.keys()].filter((k) => k.startsWith('filament:'));
  if (!filaments.length) {
    const d = sections.get('');
    if (d.temperature === undefined && d.first_layer_temperature === undefined) throw new ImportError(`${name} has no filament settings in it.`);
    return { profiles: [prusa(d.filament_settings_id?.replace(/^"|"$/g, '') || name.replace(/\.ini$/i, ''), d, name)], notes: [] };
  }
  const done = new Map();
  const flat = (section, chain = []) => {
    if (done.has(section)) return done.get(section);
    const own = sections.get(section);
    if (!own || chain.includes(section)) return {};
    const out = {};
    for (const parent of (own.inherits || '').split(';').map((s) => s.trim()).filter(Boolean)) Object.assign(out, flat('filament:' + parent, [...chain, section]));
    Object.assign(out, own);
    done.set(section, out);
    return out;
  };
  // *names in stars* are parts other presets are made of.
  const profiles = filaments.map((s) => [s.slice(9), flat(s)]).filter(([title]) => !/^\*.*\*$/.test(title)).map(([title, d]) => prusa(title, { ...d, inherits: '' }, name));
  if (!profiles.length) throw new ImportError(`${name} has no filament settings in it.`);
  return { profiles, notes: [] };
}

function prusa(title, d, from) {
  const settings = {}, notes = [];
  const one = (v) => { const s = String(v ?? '').split(',')[0].trim().replace(/^"|"$/g, ''); return s === 'nil' || s === '' ? '' : number(s); };
  for (const [k, to] of Object.entries(PRUSA)) { const v = one(d[k]); if (v !== '') settings[to] = v; }
  // 0 is "no limit" there and "no value" for the chamber.
  for (const k of ['filament_max_volumetric_speed', 'chamber_temperature', 'filament_density', 'filament_cost']) if (Number(settings[k]) === 0) delete settings[k];
  // One bed temperature there, one per plate here. The cool plate has its own, lower one.
  for (const [k, end] of [['first_layer_bed_temperature', '_initial_layer'], ['bed_temperature', '']]) {
    const v = one(d[k]);
    if (v !== '') { settings['textured_plate_temp' + end] = v; settings['hot_plate_temp' + end] = v; }
  }
  const shrink = one(d.filament_shrinkage_compensation_xy);
  if (shrink !== '' && Number(shrink)) settings.filament_shrink = String(100 - Number(shrink));
  const code = String(d.start_filament_gcode || '').replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  const pa = [...code.matchAll(/^\s*(?:M900\s+K|M572\s+S)(\d*\.?\d+)\s*(?:;.*)?$/gm)];
  if (pa.length === 1 && Number(pa[0][1]) < 2) settings.pressure_advance = number(pa[0][1]);
  else if (/M900|M572/.test(code)) notes.push('Its pressure advance depends on the printer, so it was left out.');
  const { vendor, line } = nameParts(title, d.filament_vendor === '(Unknown)' ? '' : (d.filament_vendor || '').replace(/^"|"$/g, ''));
  if (d.inherits) notes.push(`It builds on "${d.inherits}", which is not in the file.`);
  const said = (d.filament_type || '').replace(/^"|"$/g, '');
  return { name: title, vendor: vendor === 'Made for Prusa' ? '' : vendor, line, type: kindOf(said, line), printers: [], nozzles: null, inherits: '', settings, notes, from };
}

// ---------- Cura ----------

function fromCura(body, from) {
  // Read as text, never as a document: nothing in it can point anywhere. Values inside <machine> are one printer's.
  const head = body.replace(/<machine[\s>][\s\S]*?<\/machine>/g, '');
  const tag = (t) => (new RegExp(`<${t}>([^<]*)</${t}>`).exec(head)?.[1] || '').trim();
  const set = (k) => (new RegExp(`<setting key="${k}">([^<]*)</setting>`).exec(head)?.[1] || '').trim();
  const settings = {}, notes = [];
  const put = (k, v) => { if (v !== '' && !Number.isNaN(Number(v))) settings[k] = number(v); };
  for (const k of ['nozzle_temperature_initial_layer', 'nozzle_temperature']) put(k, set('print temperature'));
  for (const k of ['textured_plate_temp', 'hot_plate_temp']) { put(k, set('heated bed temperature')); put(k + '_initial_layer', set('heated bed temperature')); }
  put('chamber_temperature', set('build volume temperature'));
  put('fan_max_speed', set('print cooling'));
  put('filament_retraction_length', set('retraction amount'));
  put('filament_retraction_speed', set('retraction speed'));
  put('filament_density', tag('density'));
  const diameter = Number(tag('diameter'));
  if (diameter > 2.5) notes.push(`The file is for ${diameter} mm filament. Check that yours is 1.75 mm.`);
  if (!Object.keys(settings).length) throw new ImportError(`${from} has no print settings in it.`);
  const label = tag('label'), material = tag('material'), color = tag('color');
  return { name: [tag('brand'), label || material].filter(Boolean).join(' '), vendor: tag('brand'), line: label || [material, /^generic$/i.test(color) ? '' : color].filter(Boolean).join(' '),
           type: kindOf(material, label), printers: [], nozzles: null, inherits: '', settings, notes, from };
}

// ---------- open databases, which give ranges ----------

/** Settings from a maker's ranges. Where only a range is known the middle is taken, and the notes say so. */
export function fromRanges({ vendor, name, type, nozzle = [], preheat, bed = [], chamber, density, diameter, dry, dryHours, notes = [] }, from) {
  const settings = {}, said = [...notes];
  const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) || Number(v) === 0 ? null : Number(v));
  const mid = (a, b) => { const lo = num(a), hi = num(b); return lo !== null && hi !== null ? Math.round((lo + hi) / 10) * 5 : lo ?? hi; };
  const [lo, hi] = nozzle.map(num);
  if (lo) settings.nozzle_temperature_range_low = String(lo);
  if (hi) settings.nozzle_temperature_range_high = String(hi);
  const t = mid(...nozzle);
  if (t) {
    settings.nozzle_temperature = settings.nozzle_temperature_initial_layer = String(t);
    if (lo && hi && lo !== hi) said.push(`The maker gives ${lo} to ${hi} °C for the nozzle. The middle was taken.`);
  }
  const b = mid(...bed);
  if (b) {
    for (const k of ['textured_plate_temp', 'hot_plate_temp']) settings[k] = settings[k + '_initial_layer'] = String(b);
    const [bl, bh] = bed.map(num);
    if (bl && bh && bl !== bh) said.push(`The maker gives ${bl} to ${bh} °C for the bed. The middle was taken.`);
  }
  if (num(chamber)) settings.chamber_temperature = String(num(chamber));
  if (num(density)) settings.filament_density = String(num(density));
  if (num(diameter)) settings.filament_diameter = String(num(diameter));
  if (num(dry)) settings.filament_dev_ams_drying_temperature = String(num(dry));
  if (num(dryHours)) settings.filament_dev_ams_drying_time = String(num(dryHours));
  const { vendor: v, line } = nameParts(name || '', vendor || '');
  return { name: [vendor, name].filter(Boolean).join(' '), vendor: v || vendor || '', line, type: kind(type) || kindIn(name), printers: [], nozzles: null, inherits: '', settings, notes: said, from };
}

// Open Filament Database (openfilamentdatabase.org)
function fromOpenDatabase(d, from) {
  return fromRanges({ vendor: d.brand || d.brand_name || '', name: d.name, type: d.material || kindIn(d.name), nozzle: [d.min_print_temperature, d.max_print_temperature],
    bed: [d.min_bed_temperature, d.max_bed_temperature], chamber: d.chamber_temperature, density: d.density, diameter: d.diameter, dry: d.dry_temperature, dryHours: d.dry_time }, from);
}

// OpenPrintTag (one flat YAML file per filament; only its plain "key: value" lines are read)
function fromOpenPrintTag(body, from) {
  const at = {}; let section = '';
  for (const line of body.split(/\r?\n/)) {
    const m = /^(\s*)([a-z_]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const value = m[3].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!m[1]) { section = value ? '' : m[2]; at[m[2]] = value; } else at[`${section}.${m[2]}`] = value;
  }
  const p = (k) => at['properties.' + k];
  const brand = (at['brand.slug'] || '').replace(/-/g, ' ');
  const vendor = MAKERS.find((m) => m.toLowerCase() === brand) || brand.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  if (!p('min_print_temperature') && !p('max_print_temperature')) throw new ImportError(`${from} has no temperatures in it.`);
  return fromRanges({ vendor, name: at.name, type: at.type, nozzle: [p('min_print_temperature'), p('max_print_temperature')], bed: [p('min_bed_temperature'), p('max_bed_temperature')],
    chamber: p('chamber_temperature'), density: p('density'), diameter: p('filament_diameter'), dry: p('drying_temperature'), dryHours: p('drying_time') ? Number(p('drying_time')) / 60 : '' }, from);
}

// ---------- one filament out of its profiles ----------

/**
 * The filaments a set of profiles describes: [{ vendor, line, type, settings, printers: { model: settings }, models, inherits, notes, profiles }].
 * A value most printers share is the filament's; a printer whose value differs keeps its own. Values for nozzles
 * other than 0.4 mm are used only for printers that have no 0.4 mm profile.
 */
export function collect(profiles) {
  const byName = new Map();
  for (const p of profiles) {
    const k = (p.vendor + '|' + p.line).toLowerCase();
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(p);
  }
  return [...byName.values()].map((list) => {
    const perModel = new Map();
    const plain = [];
    for (const p of list) {
      const at = p.printers.map(printerOf);
      if (!at.length) { plain.push(p); continue; }
      for (const { model, nozzle } of at) {
        const have = perModel.get(model);
        if (!have || (have.nozzle !== '0.4' && nozzle === '0.4')) perModel.set(model, { p, nozzle });
      }
    }
    const from = plain.length ? plain : [...perModel.values()].map((x) => x.p);
    const settings = shared(from.map((p) => p.settings));
    const printers = {};
    for (const [model, { p }] of perModel) {
      const own = differs(p.settings, settings);
      if (own) printers[model] = own;
    }
    const type = list.find((p) => p.type)?.type || kindIn(list[0].line) || kindIn(list.find((p) => p.inherits)?.inherits);
    return { vendor: list[0].vendor, line: list[0].line, type, settings, printers, models: [...perModel.keys()],
             inherits: [...new Set(list.map((p) => p.inherits).filter(Boolean))], notes: [...new Set(list.flatMap((p) => p.notes))], profiles: list.length };
  }).sort((a, b) => (a.vendor + a.line).localeCompare(b.vendor + b.line));
}

function shared(all) {
  const vote = (values) => {
    const n = new Map();
    for (const v of values) if (v !== undefined) n.set(v, (n.get(v) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const out = {}, hf = {};
  for (const k of new Set(all.flatMap((s) => Object.keys(s)))) {
    if (k === 'hf') continue;
    out[k] = vote(all.map((s) => s[k]));
  }
  for (const k of new Set(all.flatMap((s) => Object.keys(s.hf || {})))) hf[k] = vote(all.map((s) => s.hf?.[k]));
  if (Object.keys(hf).length) out.hf = hf;
  return out;
}

// What the filament is made of is the same on every printer, whatever two files say.
const SAME = new Set(['filament_density', 'filament_diameter', 'filament_shrink', 'filament_cost', 'temperature_vitrification', 'required_nozzle_HRC',
  'filament_dev_ams_drying_temperature', 'filament_dev_ams_drying_time', 'nozzle_temperature_range_low', 'nozzle_temperature_range_high']);

function differs(own, all) {
  const out = {}, hf = {};
  for (const [k, v] of Object.entries(own)) if (k !== 'hf' && !SAME.has(k) && v !== all[k]) out[k] = v;
  for (const [k, v] of Object.entries(own.hf || {})) if (v !== all.hf?.[k]) hf[k] = v;
  if (Object.keys(hf).length) out.hf = hf;
  return Object.keys(out).length ? out : null;
}
