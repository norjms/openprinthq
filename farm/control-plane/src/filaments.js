// OpenPrintHQ Farm control-plane - the farm's own filaments
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A filament is added once, on the Filament page: who makes it, what it is, and the print settings that differ from the
// slicer's own ones for that material. From it the farm makes, whenever it changes or a printer is added:
//
//   Bambu's cloud   one profile per kind of Bambu printer on the farm, in the Bambu account the farm is signed in to.
//                   Printers get their owner's filaments from there (nothing sends them one over the network), so this
//                   is what puts the filament on their screens. Only a profile that builds on nothing carries its own
//                   filament id and is given to a printer, so each is complete in itself.
//   OrcaSlicer      a vendor of the slicer's own kind ("OpenPrintHQ"), with a profile per printer: what a slicer loads
//                   from there is a system profile, not one of the person's.
//
// What a filament doesn't set comes from the slicing service's profiles for that material and printer, read when it is
// needed. The same filament id is used everywhere, so a slot a person sets on a printer's screen is the same filament
// in the slicer.
//
// This module is the pure part and the work with the engine and the slicer; server.js has the routes, db.js the table.
import { createHash } from 'node:crypto';
import { FIELD, TYPES, checkSettings } from './filament-fields.js';

export const VENDOR = 'OpenPrintHQ';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- names and ids ----------

/** What the filament is called everywhere: its maker, then its own name, the maker only once. */
export function fullName(f) {
  const vendor = text(f.vendor, 60), name = text(f.name, 80);
  return name.toLowerCase().startsWith(vendor.toLowerCase() + ' ') || !vendor ? name : `${vendor} ${name}`;
}

// Characters a preset's name can't hold: the slicers keep each one in a file of its name, and "@" ends the filament's
// part of it.
export const badName = (s) => /[<>[\]:/\\|?*"@;]/.exec(String(s || ''))?.[0] || null;

/** The filament id the slicers and the printers go by: "P" and 7 hex digits, as Bambu Studio makes them. */
export function filamentId(name, taken = () => false) {
  for (let i = 0; ; i += 1) {
    const id = 'P' + createHash('md5').update(`${name.toLowerCase()}@openprinthq${i ? '#' + i : ''}`).digest('hex').slice(0, 7);
    if (!taken(id)) return id;
  }
}

/** A filament as it comes from the page, checked: { filament } or { error }. */
export function checkFilament(b) {
  if (!b || typeof b !== 'object') return { error: 'nothing to save' };
  const vendor = text(b.vendor, 60), name = text(b.name, 80);
  if (!vendor) return { error: 'Say who makes it.' };
  if (!name) return { error: 'Give the filament a name.' };
  const bad = badName(vendor + name);
  if (bad) return { error: `A filament's name can't have ${bad} in it.` };
  if (!TYPES.includes(b.type)) return { error: 'Pick what kind of filament it is.' };
  const all = checkSettings(b.settings);
  if (all.error) return all;
  const printers = {};
  for (const [model, own] of Object.entries(b.printers && typeof b.printers === 'object' ? b.printers : {})) {
    const m = text(model, 80);
    const r = checkSettings(own);
    if (r.error) return { error: `${m}: ${r.error}` };
    if (m && Object.keys(r.settings).length) printers[m] = r.settings;
  }
  const s = b.source && typeof b.source === 'object' ? b.source : null;
  const source = s ? { kind: text(s.kind, 20), name: text(s.name, 160), url: /^https:\/\//.test(s.url || '') ? text(s.url, 300) : null, license: text(s.license, 40) || null } : null;
  return { filament: { vendor, name, type: b.type, base: text(b.base, 80) || null, support: !!b.support, to_bambu: b.to_bambu !== false, settings: all.settings, printers, source } };
}

// ---------- the slicer's own profiles, to build on ----------

/** "Bambu Lab H2C 0.4 nozzle" -> { model: 'Bambu Lab H2C', nozzle: '0.4 nozzle' }; "Snapmaker U1 (0.4 nozzle)" too. */
export function presetParts(name) {
  const m = /^(.*?)\s*\(?((?:HF)?\d\.\d+(?:\+\d\.\d+)? nozzle)\)?$/.exec(String(name || ''));
  return m ? { model: m[1].trim(), nozzle: m[2] } : null;
}
const size = (nozzle) => Number(/\d\.\d+/.exec(nozzle)?.[0] || 0);

/** The materials the slicer has a plain profile for: [{ name: 'Generic PLA Silk', type: 'PLA' }]. */
export function basesOf(bundled) {
  const out = new Map();
  for (const f of bundled.filament || []) {
    const name = String(f.name).replace(/\s*@.*$/, '');
    if (name.startsWith('Generic ') && f.filament_type && !out.has(name)) out.set(name, { name, type: f.filament_type });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The profile a filament builds on when nobody picked one. */
export function defaultBase(bundled, type) {
  const bases = basesOf(bundled);
  const near = { 'PLA-AERO': 'PLA', 'ASA-AERO': 'ASA', 'ABS-GF': 'ABS', 'ASA-CF': 'ASA', 'TPU-AMS': 'TPU for AMS', 'PA6-CF': 'PA-CF', 'PA6-GF': 'PA-CF', 'PA-GF': 'PA-CF', 'PET-CF': 'PETG-CF' };
  for (const n of [type, near[type], String(type).split('-')[0], 'PLA']) if (n && bases.some((b) => b.name === `Generic ${n}`)) return `Generic ${n}`;
  return bases[0]?.name || null;
}

/**
 * Which of the slicer's filament profiles fits which nozzles of one printer:
 *   [{ profile: 'Generic PLA @BBL H2C', nozzles: ['0.6 nozzle', '0.8 nozzle'], presets: ['Bambu Lab H2C 0.6 nozzle', ...] }]
 * The one with the 0.4 mm nozzle comes first. A printer the slicer has none for builds on the profile it has for any
 * printer ("Generic PLA @System").
 */
export function fits(bundled, base, model) {
  const presets = (bundled.printer || []).map((p) => p.name).filter((n) => presetParts(n)?.model === model);
  const mine = (bundled.filament || []).filter((f) => new RegExp(`^${esc(base)}( @|$)`).test(f.name));
  const any = mine.find((f) => f.name === `${base} @System`) || mine.find((f) => f.name === base);
  const groups = new Map();
  for (const preset of presets) {
    const f = mine.find((x) => (x.compatible_printers || []).includes(preset)) || any;
    if (!f) continue;
    if (!groups.has(f.name)) groups.set(f.name, { profile: f.name, nozzles: [], presets: [] });
    groups.get(f.name).nozzles.push(presetParts(preset).nozzle);
    groups.get(f.name).presets.push(preset);
  }
  const at = (g) => (g.nozzles.includes('0.4 nozzle') ? 0 : 1);
  return [...groups.values()].sort((a, b) => at(a) - at(b) || size(a.nozzles[0]) - size(b.nozzles[0]));
}

/**
 * A profile with the templates it includes. Bambu Lab's profiles take what they have per kind of nozzle ("Direct Drive
 * Standard", "Direct Drive High Flow", ...) from a template they name in `include`, which the slicing service leaves out
 * when it follows a profile's parents. In OrcaSlicer a template stands above the parents and below the profile itself. A
 * template's lists have a value per kind of nozzle, so one that is shorter in the profile came from a parent.
 */
export async function withIncludes(profile, get) {
  const out = { ...profile };
  for (const name of [profile.include ?? []].flat()) {
    for (const [k, v] of Object.entries((await get(name)) || {})) {
      if (HEAD.has(k)) continue;
      if (out[k] === undefined || (Array.isArray(v) && v.length > [out[k]].flat().length)) out[k] = v;
    }
  }
  delete out.include;
  return out;
}

// ---------- what a printer's slot can be set to ----------

/** A profile's name without its printer ("Push Plastic PETG @BBL H2C 0.4 nozzle"). */
const titleOf = (name) => String(name).replace(/\s*@.*$/, '').trim();

/**
 * Every filament the slicer has for one printer, once, whatever nozzle is fitted right now: [{ title, vendor, type, profile }].
 * What is in a slot doesn't change with the nozzle, so a filament with a profile for one size only is there too. A printer
 * the slicer doesn't know gets the ones for any printer, and the ones it has for Bambu Lab's others. Prusament has profiles
 * for Prusa's printers alone, and is loaded in all of them.
 */
export function slotFilaments(bundled, model) {
  const known = !!model && (bundled.printer || []).some((p) => presetParts(p.name)?.model === model);
  const by = new Map();
  for (const f of bundled.filament || []) {
    const title = titleOf(f.name);
    if (!title || !f.filament_type) continue;
    const mine = (f.compatible_printers || []).map(presetParts).filter((p) => p && p.model === model);
    const rank = mine.length ? (mine.some((p) => p.nozzle === '0.4 nozzle') ? 0 : 1) : / @System$/.test(f.name) ? 2 : !known && / @BBL /.test(f.name) ? 3 : /^Prusament /.test(title) ? 4 : null;
    if (rank === null || (by.has(title) && by.get(title).rank <= rank)) continue;
    by.set(title, { rank, title, vendor: /^Prusament /.test(title) ? 'Prusament' : [f.filament_vendor ?? []].flat()[0] || 'Generic', type: f.filament_type, profile: f.name });
  }
  return [...by.values()].map(({ rank, ...f }) => f);
}

/** The list for the slot window: the farm's own filaments take the place of the slicer's of the same name. */
export function slotList(slicers, own) {
  const mine = own.map((f) => ({ id: f.filament_id, title: fullName(f), vendor: f.vendor, type: f.type, low: f.low, high: f.high, own: true }));
  const names = new Set(mine.map((f) => f.title.toLowerCase()));
  for (const f of own) if (makersOwn(f)) names.add(f.base.toLowerCase());
  const first = (v) => (v === 'Generic' ? 0 : 1);
  return [...slicers.filter((f) => f.id && !names.has(f.title.toLowerCase())), ...mine]
    .sort((a, b) => first(a.vendor) - first(b.vendor) || a.vendor.localeCompare(b.vendor, 'en', { sensitivity: 'base' }) || a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true }));
}

// ---------- a filament's settings on top of a profile ----------

// Keys that say what a profile is, not how to print.
const HEAD = new Set(['name', 'type', 'from', 'instantiation', 'inherits', 'include', 'setting_id', 'filament_id', 'description', 'renamed_from',
  'compatible_printers', 'compatible_printers_condition', 'compatible_prints', 'compatible_prints_condition', 'filament_settings_id', 'filament_vendor', 'filament_type',
  'version', 'is_custom_defined', 'base_id', 'filament_notes', 'filament_ingredients_safe', 'filament_emission_safe', 'filament_contact_safe']);

/** What one printer prints with: the filament's settings, and over them that printer's own. */
export function settingsFor(f, model) {
  const own = f.printers?.[model] || {};
  const out = { ...f.settings, ...own };
  // A value set for this printer counts for its high-flow nozzles too, unless they have one of their own.
  const hf = { ...(f.settings?.hf || {}) };
  for (const k of Object.keys(own)) if (k !== 'hf') delete hf[k];
  delete out.hf;
  return { all: out, hf: { ...hf, ...(own.hf || {}) } };
}

/** Is this one of fits() for high-flow nozzles only? */
export const isHighFlow = (g) => g.nozzles.every((n) => n.startsWith('HF'));

/** A complete set of print settings: the profile's, with the filament's in place of its own. */
export function settle(f, model, profile, highFlow = false) {
  const { all, hf } = settingsFor(f, model);
  // A profile for high-flow nozzles alone, as Prusa has them: their values are its only ones.
  if (highFlow) Object.assign(all, hf);
  const out = {};
  for (const [k, v] of Object.entries(profile)) if (!HEAD.has(k)) out[k] = Array.isArray(v) ? v.map(String) : String(v);
  const long = (k) => (Array.isArray(out[k]) && out[k].length ? out[k].length : 1);
  for (const [k, v] of Object.entries(all)) {
    const def = FIELD.get(k);
    const value = def?.kind === 'percent' ? `${v}%` : def?.kind === 'code' ? (v.endsWith('\n') ? v : v + '\n') : v;
    const n = def?.hf || def?.each ? long(k) : Math.max(1, long(k));
    out[k] = Array(n).fill(value);
  }
  // High-flow nozzles have their own places in the lists, on the printers that take them.
  const kinds = [profile.filament_extruder_variant ?? []].flat();
  const high = (i) => (kinds.length ? /high flow/i.test(kinds[i % kinds.length]) : i % 2 === 1);
  for (const [k, v] of Object.entries(hf)) if (long(k) > 1) out[k] = out[k].map((x, i) => (high(i) ? v : x));
  if (all.pressure_advance !== undefined) out.enable_pressure_advance = ['1'];
  if (Number(all.chamber_temperature) > 0) out.activate_chamber_temp_control = ['1'];
  // The range has to hold the temperatures it is about.
  const temps = ['nozzle_temperature', 'nozzle_temperature_initial_layer'].flatMap((k) => out[k] || []).map(Number).filter((v) => v > 0);
  if (temps.length) {
    const low = Number(out.nozzle_temperature_range_low?.[0]), high = Number(out.nozzle_temperature_range_high?.[0]);
    if (!low || Math.min(...temps) < low) out.nozzle_temperature_range_low = [String(Math.min(...temps))];
    if (!high || Math.max(...temps) > high) out.nozzle_temperature_range_high = [String(Math.max(...temps))];
  }
  return out;
}

// ---------- OrcaSlicer: the vendor "OpenPrintHQ" ----------

/**
 * A filament that builds on one of its maker's profiles the slicer already has ("SUNLU PLA+") rather than on a plain one
 * ("Generic PLA"): that profile's name, else null.
 */
export const makersOwn = (f) => (f.base && !f.base.startsWith('Generic ') ? f.base : null);
const unchanged = (f, model) => { const { all, hf } = settingsFor(f, model); return !Object.keys(all).length && !Object.keys(hf).length; };

const fileName = (s) => s.replace(/[^\w .+()-]+/g, '_');
const suffix = (g) => (g.nozzles.includes('0.4 nozzle') ? '' : ' ' + [...g.nozzles].sort((a, b) => size(a) - size(b))[0]);

/**
 * The system profiles of one filament: [{ name, sub_path, profile }], one per printer and set of nozzles the slicer keeps
 * apart. `resolve(name)` answers one of the slicer's own profiles, complete.
 */
export async function orcaProfiles(f, models, bundled, resolve) {
  const out = [];
  const base = f.base || defaultBase(bundled, f.type), own = makersOwn(f);
  for (const model of models) {
    // The slicer has this very filament for the printer already. Only Bambu Lab's printers name what is loaded by the farm's id.
    if (own && !model.startsWith('Bambu Lab ') && unchanged(f, model)) continue;
    for (const g of fits(bundled, base, model)) {
      // The slicer hides its profile for any printer behind one of the same name for this printer, so the filament stays in the
      // list once. A profile it has for just this printer isn't hidden, and the farm's then goes by its full name.
      const title = own && / @System$/.test(g.profile) ? own : fullName(f);
      const name = `${title} @${model}${suffix(g)}`;
      const profile = await resolve(g.profile);
      const settled = settle(f, model, profile, isHighFlow(g));
      // The slicer tells more materials apart (PCTG-CF) than Bambu's cloud, which the filament's own type is for.
      const kind = own ? [profile.filament_type ?? []].flat()[0] : null;
      // OrcaSlicer's own name for the chamber's temperature.
      if (settled.chamber_temperatures && !settled.chamber_temperature) settled.chamber_temperature = settled.chamber_temperatures;
      delete settled.chamber_temperatures;
      out.push({
        name, sub_path: `filament/${fileName(name)}.json`,
        profile: {
          type: 'filament', name, from: 'system', instantiation: 'true', setting_id: 'O' + createHash('md5').update(name).digest('hex').slice(0, 9),
          filament_id: f.filament_id, ...settled, filament_vendor: [f.vendor], filament_type: [kind?.startsWith(f.type) ? kind : f.type], filament_is_support: [f.support ? '1' : '0'],
          compatible_printers: g.presets
        }
      });
    }
  }
  return out;
}

/** The whole vendor, as the slicer keeps one: OpenPrintHQ.json and the profiles it lists. `revision` counts up. */
export function orcaVendor(files, revision) {
  const r = Math.max(1, Math.floor(Number(revision) || 1));
  const pad = (v) => String(v).padStart(2, '0');
  return {
    vendor: VENDOR,
    index: {
      name: VENDOR, version: `01.${pad(Math.floor(r / 10000) % 100)}.${pad(Math.floor(r / 100) % 100)}.${pad(r % 100)}`, force_update: '0', description: 'Filaments added in your OpenPrintHQ hub',
      machine_model_list: [], process_list: [], filament_list: files.map(({ name, sub_path }) => ({ name, sub_path })), machine_list: []
    },
    files: files.map(({ sub_path, profile }) => ({ sub_path, profile }))
  };
}

// ---------- Bambu's cloud ----------

// The print settings Bambu Studio knows for a filament. OrcaSlicer has more, which it would refuse.
const STUDIO = new Set(`activate_air_filtration additional_cooling_fan_speed additional_fan_full_speed_layer chamber_temperatures circle_compensation_speed
close_additional_fan_first_x_layers close_fan_the_first_x_layers complete_print_exhaust_fan_speed cool_plate_temp cool_plate_temp_initial_layer
cooling_perimeter_transition_distance cooling_slowdown_logic counter_coef_1 counter_coef_2 counter_coef_3 counter_limit_max counter_limit_min
default_filament_colour diameter_limit during_print_exhaust_fan_speed enable_overhang_bridge_fan enable_pressure_advance eng_plate_temp eng_plate_temp_initial_layer
fan_cooling_layer_time fan_max_speed fan_min_speed filament_adaptive_volumetric_speed filament_adhesiveness_category filament_bridge_speed filament_change_length
filament_change_length_nc filament_cooling_before_tower filament_cost filament_density filament_deretraction_speed filament_dev_ams_drying_ams_limitations
filament_dev_ams_drying_heat_distortion_temperature filament_dev_ams_drying_temperature filament_dev_ams_drying_time filament_dev_chamber_drying_bed_temperature
filament_dev_chamber_drying_time filament_dev_drying_cooling_temperature filament_dev_drying_softening_temperature filament_diameter filament_enable_overhang_speed
filament_end_gcode filament_extruder_compatibility filament_extruder_variant filament_flow_ratio filament_flush_temp filament_flush_temp_fast
filament_flush_volumetric_speed filament_is_support filament_long_retractions_when_cut filament_max_volumetric_speed filament_metal_stickiness
filament_minimal_purge_on_wipe_tower filament_overhang_1_4_speed filament_overhang_2_4_speed filament_overhang_3_4_speed filament_overhang_4_4_speed
filament_overhang_totally_speed filament_pre_cooling_temperature filament_pre_cooling_temperature_nc filament_preheat_temperature_delta filament_prime_volume
filament_prime_volume_nc filament_printable filament_ramming_travel_time filament_ramming_travel_time_nc filament_ramming_volumetric_speed
filament_ramming_volumetric_speed_nc filament_retract_before_wipe filament_retract_length_nc filament_retract_restart_extra filament_retract_when_changing_layer
filament_retraction_distances_when_cut filament_retraction_length filament_retraction_minimum_travel filament_retraction_speed filament_scarf_gap
filament_scarf_height filament_scarf_length filament_scarf_seam_type filament_shrink filament_soluble filament_start_gcode filament_tower_interface_pre_extrusion_dist
filament_tower_interface_pre_extrusion_length filament_tower_interface_print_temp filament_tower_interface_purge_volume filament_tower_ironing_area
filament_velocity_adaptation_factor filament_wipe filament_wipe_distance filament_z_hop filament_z_hop_types first_x_layer_fan_speed full_fan_speed_layer hole_coef_1
hole_coef_2 hole_coef_3 hole_limit_max hole_limit_min hot_plate_temp hot_plate_temp_initial_layer impact_strength_z long_retractions_when_ec
no_slow_down_for_cooling_on_outwalls nozzle_temperature nozzle_temperature_initial_layer nozzle_temperature_range_high nozzle_temperature_range_low
overhang_fan_speed overhang_fan_threshold overhang_threshold_participating_cooling override_process_overhang_speed pre_start_fan_time pressure_advance
reduce_fan_stop_start_freq required_nozzle_HRC retraction_distances_when_ec slow_down_for_layer_cooling slow_down_layer_time slow_down_min_speed supertack_plate_temp
supertack_plate_temp_initial_layer temperature_vitrification textured_plate_temp textured_plate_temp_initial_layer volumetric_speed_coefficients`.split(/\s+/));
// Lists of words are written with quotes and semicolons, all others with commas.
const WORDS = new Set(['compatible_printers', 'compatible_prints', 'default_filament_colour', 'filament_end_gcode', 'filament_extruder_variant', 'filament_settings_id',
  'filament_start_gcode', 'filament_type', 'filament_vendor', 'volumetric_speed_coefficients']);

const quoted = (s) => (s !== '' && !/[\s\\";]/.test(s) ? s : '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') + '"');
/** A value as the slicers write it in a preset they send to Bambu's cloud. */
export function written(key, v) {
  const list = Array.isArray(v) ? v : [v];
  return WORDS.has(key) ? list.map((s) => quoted(String(s))).join(';') : list.join(',');
}

export const CLOUD_VERSION = '2.7.0.2';

/** What the farm asks Bambu's cloud to keep for one filament on one kind of printer: the body of POST /cloud/settings. */
export async function cloudPreset(f, model, bundled, resolve) {
  const title = fullName(f), base = f.base || defaultBase(bundled, f.type);
  const sets = fits(bundled, base, model);
  const main = sets[0];
  // A printer the slicer doesn't know yet still gets the filament: its screen needs the name, the material and the temperatures.
  const profile = await resolve(main?.profile || `${base} @System`);
  const settled = settle(f, model, profile);
  if (settled.chamber_temperature) settled.chamber_temperatures = settled.chamber_temperature;
  const nozzles = sets.flatMap((g) => g.presets).filter((p) => size(presetParts(p).nozzle) >= 0.4);
  const name = `${title} @${model}`;
  const setting = { inherits: '' };
  for (const [k, v] of Object.entries(settled)) if (STUDIO.has(k)) setting[k] = written(k, v);
  Object.assign(setting, {
    filament_id: f.filament_id, filament_settings_id: written('filament_settings_id', [name]), filament_type: written('filament_type', [f.type]), filament_vendor: written('filament_vendor', [f.vendor]),
    filament_is_support: f.support ? '1' : '0', compatible_printers: written('compatible_printers', nozzles.length ? nozzles : [`${model} 0.4 nozzle`]),
    compatible_printers_condition: '', compatible_prints: '', compatible_prints_condition: '', filament_notes: ''
  });
  return { type: 'filament', name, base_id: '', version: CLOUD_VERSION, setting };
}

/** Changes when what would be sent does. */
export const fingerprint = (preset) => createHash('sha256').update(JSON.stringify([preset.name, Object.entries(preset.setting).sort()])).digest('hex').slice(0, 24);

/** Why Bambu's cloud didn't take one, in words. */
export function cloudWhy(status, message) {
  const m = String(message || '');
  if (status === 401) return { why: 'signed_out', text: 'The farm is signed out of Bambu Lab. Sign in under Settings, Bambu account.' };
  if (/\b14\b|limit|exceed|quota/i.test(m)) return { why: 'full', text: 'Your Bambu account has no room for more filaments. Delete some you no longer use in Bambu Studio.' };
  if (/captcha|cloudflare|challenge|418|429/i.test(m)) return { why: 'later', text: 'Bambu Lab is turning requests away right now. The farm tries again by itself.' };
  return { why: 'later', text: 'Bambu Lab did not answer as expected. The farm tries again by itself.' };
}

/**
 * The filament id somebody's own presets of the same name already have in the account, or null: theirs and the farm's
 * are then the same filament on a printer. Only asked before the farm has sent any of its own.
 */
export function knownId(f, list) {
  if (Object.values(f.bambu || {}).some((r) => r.setting_id)) return null;
  const start = `${fullName(f)} @`.toLowerCase();
  const id = list.find((p) => String(p.name).toLowerCase().startsWith(start) && /^P[0-9a-f]{7}$/i.test(p.filament_id || ''))?.filament_id;
  return id && id !== f.filament_id ? id : null;
}

/**
 * Brings the Bambu account in line with one filament. `cloud` is { list, create, remove }; `sent` is what is known to be
 * there already: { [model]: { setting_id, print, name } }. Only presets the farm made are ever changed or removed: one of
 * the same name that somebody else made stays as it is, and is reported as "theirs".
 * Answers the new `sent`, a row per model with state: 'on' | 'theirs' | 'failed', and what went wrong.
 */
export async function syncOne(f, models, sent, cloud, make, now = () => new Date().toISOString()) {
  const out = {};
  const find = async (test) => (await cloud.list()).find(test);
  const kept = async (row) => (row?.setting_id && (await find((p) => p.setting_id === row.setting_id)) ? row.setting_id : null);
  const wanted = f.to_bambu && !f.deleted ? models : [];
  // Sent once and not wanted any more.
  for (const [model, row] of Object.entries(sent || {})) {
    if (wanted.includes(model)) continue;
    const id = await kept(row);
    if (!id) continue;
    try { await cloud.remove(id); } catch (e) { out[model] = { ...row, state: 'failed', ...cloudWhy(e.status, e.message), at: now() }; }
  }
  for (const model of wanted) {
    const had = sent?.[model];
    const preset = await make(model);
    const print = fingerprint(preset);
    const on = (setting_id) => ({ state: 'on', setting_id, print, name: preset.name, at: now() });
    let mine = await kept(had);
    if (mine && had.print === print && had.state === 'on') { out[model] = had; continue; }
    const same = await find((p) => p.name === preset.name && p.setting_id !== mine);
    if (same) {
      // One that was sent, with the answer lost on the way, is the farm's own.
      out[model] = had?.tried && !mine && same.filament_id === f.filament_id ? on(same.setting_id) : { state: 'theirs', name: preset.name, at: now(), ...(mine ? { setting_id: mine } : {}) };
      continue;
    }
    let tried = false;
    try {
      // Bambu's service has no change that is safe to repeat, so a changed preset is made anew. The filament id in it stays.
      if (mine) await cloud.remove(mine);
      tried = true;
      const made = await cloud.create(preset);
      if (!made?.setting_id) throw Object.assign(new Error('no id came back'), { status: 502 });
      out[model] = on(made.setting_id);
    } catch (e) {
      mine = await kept(had);
      out[model] = { state: 'failed', name: preset.name, ...cloudWhy(e.status, e.message), at: now(), ...(tried ? { tried: true } : {}), ...(mine ? { setting_id: mine } : {}) };
      if (e.status === 401) break;
    }
  }
  for (const model of wanted) if (!out[model]) out[model] = { ...(sent?.[model] || {}), state: 'failed', ...cloudWhy(401), at: now() };
  return out;
}
