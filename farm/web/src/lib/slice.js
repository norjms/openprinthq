// OpenPrintHQ Farm, what the Slice dialog offers for a file and a printer.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pure functions, so they can be tested without a page (test/slice.test.mjs).
//
// - The printers are the farm's own (the control-plane's /slicer/printers): each with the OrcaSlicer printer it
//   is ("inherits", e.g. "Bambu Lab H2D 0.4 nozzle") and the name of the person's own printer for it in OrcaSlicer
//   ("preset", "H2D - OpenPrintHQ Farm"), which reaches the engine through the same Orca Cloud account the
//   OrcaSlicer desktop syncs with.
// - The presets are the engine's listing (/slicer/presets): OrcaSlicer's own ("standard"), and the person's
//   ("orca_cloud", Bambu "cloud", imported "local"). OrcaSlicer's own carry the printers they fit
//   (compatible_printers), worked out by the slicing service from OrcaSlicer's profiles.
// - The filaments are mapped slot by slot: one row per filament the plate uses, each pointing at a filament loaded
//   in the chosen printer (/slicer/loaded-spools), and the filament preset follows from that slot.

export const USER_TIERS = ['orca_cloud', 'cloud', 'local'];
const TIERS = [...USER_TIERS, 'standard'];
const TIER_LABEL = { orca_cloud: 'Orca Cloud', cloud: 'Bambu Cloud', local: 'imported', standard: 'OrcaSlicer' };

export const keyOf = (p) => `${p.source}::${p.id}`;

/** The engine's listing as three flat lists, the person's own presets first. */
export function flattenPresets(cats) {
  const out = { printer: [], process: [], filament: [] };
  for (const tier of TIERS) {
    for (const kind of Object.keys(out)) {
      const arr = cats?.[tier]?.[kind];
      if (!Array.isArray(arr)) continue;
      for (const p of arr) {
        if (!p?.id) continue;
        out[kind].push({
          source: p.source || tier,
          id: String(p.id),
          name: p.name || String(p.id),
          inherits: p.inherits || null,
          compatible_printers: Array.isArray(p.compatible_printers) ? p.compatible_printers : null,
          filament_type: p.filament_type || null,
          user: tier !== 'standard',
          tier
        });
      }
    }
  }
  return out;
}

export function tierLabel(p) { return TIER_LABEL[p?.tier || p?.source] || ''; }

/** "Bambu Lab H2D 0.4 nozzle" with another nozzle: "... 0.6 nozzle", "Snapmaker U1 (0.6 nozzle)". */
export function withNozzle(systemName, diameter) {
  const d = Number(diameter);
  if (!systemName || !Number.isFinite(d) || d <= 0) return systemName;
  const txt = String(d);
  return String(systemName).replace(/\b0?\.\d+(?=\s*nozzle)/i, txt.startsWith('0') ? txt : '0' + txt);
}

/**
 * The OrcaSlicer printer a farm printer slices as: its 0.4 system preset, moved to the nozzle the printer reports
 * when OrcaSlicer has that one.
 */
export function systemPrinterFor(farmPrinter, presets, nozzle) {
  const base = farmPrinter?.inherits || null;
  if (!base) return null;
  const standard = new Set((presets?.printer || []).filter((p) => p.source === 'standard').map((p) => p.name));
  const moved = withNozzle(base, nozzle);
  if (moved !== base && standard.has(moved)) return moved;
  return base;
}

/**
 * The printer profiles that fit a farm printer, best first: the person's own printer for it (named after the farm
 * printer), then their other printers saved from the same OrcaSlicer printer, then OrcaSlicer's own. Their own is left
 * out while it is for another nozzle than the printer reports.
 */
export function printerProfiles(farmPrinter, presets, systemName) {
  const list = presets?.printer || [];
  const own = [];
  const others = [];
  let system = null;
  for (const p of list) {
    if (p.user && farmPrinter?.preset && p.name === farmPrinter.preset && (!p.inherits || !systemName || p.inherits === systemName)) own.push(p);
    else if (p.user && systemName && p.inherits === systemName) others.push(p);
    else if (!p.user && systemName && p.name === systemName) system = p;
  }
  return [...own, ...others, ...(system ? [system] : [])];
}

/** The OrcaSlicer printer a profile stands for (what compatibility is checked against). */
export function systemOf(profile, fallback) {
  if (!profile) return fallback || null;
  if (!profile.user) return profile.name;
  return profile.inherits || fallback || null;
}

function fits(p, systemName, profileName) {
  const list = p.compatible_printers;
  return Array.isArray(list) && (list.includes(systemName) || (profileName && list.includes(profileName)));
}

/**
 * Presets of one kind (process or filament) for a printer: OrcaSlicer's own that name the printer, and the person's
 * own that do, or that were saved from one that does. A person's preset that says nothing about its printer (an old
 * Bambu Cloud copy) is left out unless the printer's model is in its name.
 */
export function presetsFor(list, systemName, profileName, kind = 'process') {
  if (!systemName) return [];
  const standard = (list || []).filter((p) => !p.user && fits(p, systemName, profileName));
  const names = new Set(standard.map((p) => p.name));
  const user = (list || []).filter((p) => p.user && (
    fits(p, systemName, profileName) ||
    (p.inherits && names.has(p.inherits)) ||
    (!p.inherits && !p.compatible_printers && namesPrinter(p.name, systemName, kind === 'filament'))
  ));
  return [...user, ...standard];
}

/**
 * Whether a Bambu preset's name says it is for this printer: "@BBL H2D" for the 0.4 nozzle and
 * "@BBL H2D 0.6 nozzle" for another. Bambu Cloud lists its stock presets without their printers, and this is how
 * Bambu Studio and OrcaSlicer name them.
 */
export function namesPrinter(name, systemName, anyNozzle = false) {
  const m = /^Bambu Lab (.+?) (\d?\.\d+) nozzle$/.exec(String(systemName || ''));
  if (!m) return false;
  const tag = '@BBL ' + ({ 'X1 Carbon': 'X1C' }[m[1]] || m[1]);
  const n = String(name || '');
  const at = n.indexOf(tag);
  if (at < 0) return false;
  const rest = n.slice(at + tag.length);
  const nozzle = /^\s+(\d?\.\d+)\s*nozzle/i.exec(rest);
  if (nozzle) return Number(nozzle[1]) === Number(m[2]);
  if (/^[A-Za-z0-9]/.test(rest)) return false; // "@BBL H2DP" is another printer
  // A filament named for the printer alone fits every nozzle; a process named so is the 0.4 nozzle's.
  return anyNozzle || Number(m[2]) === 0.4;
}

/** The process to start on: the file's own when it fits, else 0.20mm Standard, else the first. */
export function defaultProcess(processes, embedded) {
  if (!processes?.length) return null;
  const bad = /0\.[2368]\s*nozzle/i;
  return (embedded && processes.find((p) => p.name === embedded)) ||
    processes.find((p) => p.user) ||
    processes.find((p) => /0\.20mm.*standard/i.test(p.name) && !bad.test(p.name)) ||
    processes.find((p) => /standard|structural|optimal/i.test(p.name) && /0\.2/.test(p.name)) ||
    processes[0];
}

// ---- loaded filament ---------------------------------------------------------------------------------------

const LETTERS = 'ABCDEFGH';

/** A loaded slot's name as the printer's own screen gives it: A1, HT-A, Rack 3, External 1. */
export function slotLabel(amsId, trayId, isHt = false) {
  const a = Number(amsId);
  const t = Number(trayId);
  if (a === 254 || a === 255) return `External ${t + 1}`;
  if (isHt || (a >= 128 && a <= 135)) return `HT-${LETTERS[a - 128] || a - 127}`;
  if (a >= 32 && a < 64) return `Rack ${t + 1}`;
  return `${LETTERS[a] || a + 1}${t + 1}`;
}

export function hexColour(c) {
  const s = String(c || '').replace(/^#/, '');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) return '';
  return '#' + s.slice(0, 6).toUpperCase();
}

/** The filaments loaded in one printer (the engine's /slicer/loaded-spools entry), as rows to choose from. */
export function loadedSlots(entry) {
  const out = [];
  for (const unit of entry?.ams || []) {
    for (const t of unit.trays || []) {
      if (!t.tray_type || t.exists === false) continue;
      out.push(slotRow(t, unit.id, unit.is_ams_ht));
    }
  }
  for (const t of entry?.external || []) {
    if (!t.tray_type) continue;
    out.push(slotRow(t, t.ams_id ?? 255, false));
  }
  return out;
}

function slotRow(t, amsId, isHt) {
  const label = slotLabel(amsId, t.tray_id, isHt);
  const what = t.tray_sub_brands || t.tray_type;
  return {
    key: `${amsId}:${t.tray_id}`,
    ams_id: amsId,
    tray_id: t.tray_id,
    label,
    type: String(t.tray_type || '').toUpperCase(),
    sub: t.tray_sub_brands || null,
    colour: hexColour(t.tray_color),
    info_idx: t.tray_info_idx || null,
    saved: t.saved_preset || null,
    text: `${label} · ${what}`
  };
}

function rgb(hex) {
  const s = String(hex || '').replace('#', '');
  if (s.length < 6) return null;
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}
function colourDistance(a, b) {
  const x = rgb(a);
  const y = rgb(b);
  if (!x || !y) return 1e6;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
const family = (t) => String(t || '').toUpperCase().replace(/[-+ ].*$/, '');

/**
 * One loaded slot per plate filament: same material and nearest colour first, then the same material family, then
 * the nearest colour; a slot is used once while others are free.
 */
export function defaultSlots(plateFilaments, slots) {
  const used = new Set();
  const out = {};
  for (const f of plateFilaments) {
    if (!slots.length) { out[f.slot_id] = null; continue; }
    const type = String(f.type || '').toUpperCase();
    const score = (s) => {
      let v = colourDistance(f.color, s.colour);
      if (s.type === type) v -= 2000;
      else if (family(s.type) === family(type)) v -= 1000;
      if (used.has(s.key)) v += 500;
      return v;
    };
    const best = slots.slice().sort((a, b) => score(a) - score(b))[0];
    out[f.slot_id] = best.key;
    used.add(best.key);
  }
  return out;
}

/**
 * The filament preset for a loaded slot: the preset the printer's slot is set to when the listing has it and it
 * fits the printer, else the closest fitting preset by material and brand.
 */
export function presetForSlot(slot, filaments, allFilaments) {
  if (!slot) return null;
  if (slot.saved) {
    const s = slot.saved;
    const hit = filaments.find((p) => p.source === s.preset_source && p.id === s.preset_id) ||
      filaments.find((p) => p.name === s.preset_name);
    if (hit) return hit;
    const listed = (allFilaments || []).find((p) => p.source === s.preset_source && p.id === s.preset_id);
    if (listed && listed.user && !listed.compatible_printers && !listed.inherits) return listed;
  }
  return presetForType(slot.type, filaments, slot.sub);
}

/** The best fitting preset for a material (and brand line, "PETG Basic"), OrcaSlicer's own Bambu ones first. */
export function presetForType(type, filaments, sub = null) {
  const t = String(type || 'PLA').toUpperCase(); // a plain model names no filament: most are printed in PLA
  const same = filaments.filter((p) => String(p.filament_type || '').toUpperCase() === t);
  const fit = same.length ? same : filaments.filter((p) => family(p.filament_type) === family(t));
  // "@System" ones fit every printer and are tuned for none: only when the printer has none of its own.
  const own = fit.filter((p) => p.user || !/@System$/.test(p.name));
  const pool = own.length ? own : fit;
  if (!pool.length) return filaments[0] || null;
  if (sub) {
    const s = String(sub).toLowerCase();
    const named = pool.find((p) => p.name.toLowerCase().includes(s));
    if (named) return named;
  }
  return pool.find((p) => /^Bambu /.test(p.name) && /basic/i.test(p.name)) ||
    pool.find((p) => /^Generic /.test(p.name)) ||
    pool.find((p) => p.user) ||
    fit.find((p) => /^Generic /.test(p.name)) || // rather than some maker's own, whose spool this may not be
    pool[0];
}

// ---- the build plate ---------------------------------------------------------------------------------------

/** OrcaSlicer's plates, as Bambu Lab sells them. */
export const PLATES = [
  ['Textured PEI Plate', 'Textured PEI plate'], ['High Temp Plate', 'Smooth PEI plate (High Temp)'], ['Cool Plate', 'Cool plate'],
  ['Supertack Plate', 'Cool plate SuperTack'], ['Textured Cool Plate', 'Textured cool plate'], ['Engineering Plate', 'Engineering plate']
];

/** The choices for a file: a project also knows the plate it was made for (''). */
export const platesFor = (isProject) => [...(isProject ? [['', 'The one in the project file']] : []), ...PLATES];

/** The plate to start on: the one on the printer when the farm knows it, else the project's own, else textured PEI, which takes
 *  every filament. */
export function defaultPlate(farmPrinter, isProject = false) {
  const on = farmPrinter?.installed_plate;
  return PLATES.some(([k]) => k === on) ? on : isProject ? '' : 'Textured PEI Plate';
}

/** Only Bambu Lab's profiles set the bed by plate, and refuse a filament the plate doesn't take. */
export const asksPlate = (systemName) => /^Bambu Lab /.test(String(systemName || ''));
