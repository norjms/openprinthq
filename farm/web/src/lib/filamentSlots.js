// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The filament sources a Bambu printer reports, as the printer page's filament
// panel shows them: AMS units with their slots, and the external spool inputs.
//
// Tray ids follow Bambu Studio's global numbering (DevFilaSystem::GetTrayIndexMap),
// the same numbering the engine uses (backend/app/utils/tray_ids.py), so a Load
// sends the id the engine expects:
//
//   AMS / AMS Lite / AMS 2 Pro    ams_id * 4 + slot
//   A2L AMS Lite (type 5)         24 + slot
//   AMS 3H (rack AMS, type 6)     28 + slot   (the H3C's, unit 32)
//   AMS-B (rack AMS, type 7)      37 + slot
//   AMS-HT (units 128-135)        ams_id
//   external input                254 / 255, and 247-255 on a rack printer
//
// A rack printer (the H3C) has one external input per hotend: input v feeds
// hotend 255 - v, so it reports nine vt_tray entries, ids 247-255.

import { externalSlotIndex } from './spoolSlots.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const RACK_TRAY_BASE = { 6: 28, 7: 37 };
const AMS_LITE_MIXED_BASE = 24;
const RACK_UNIT_TYPE = { 32: 6, 33: 7 };      // the H3C's unit and the P3C's
const RACK_EXTERNAL_FIRST = 247;

const hex = (c) => {
  const s = String(c || '').slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(s) ? '#' + s : '';
};
const num = (v) => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A unit's AMS type: its ams_type when set, else from the id (128+ AMS-HT, 32 AMS 3H, 33 AMS-B, else AMS). */
export function unitAmsType(amsId, explicit) {
  if (amsId >= 128 && amsId <= 135) return 4;
  const e = num(explicit);
  if (e !== null && e > 0 && e <= 7) return e;
  if (amsId >= 128) return 4;
  return RACK_UNIT_TYPE[amsId] || 1;
}

export const isRackType = (t) => t === 6 || t === 7;

/** Global tray id of slot `slot` of unit `amsId`. */
export function globalTrayId(amsId, slot, amsType) {
  const kind = unitAmsType(amsId, amsType);
  if (kind === 4) return amsId;
  if (kind === 5) return AMS_LITE_MIXED_BASE + slot;
  if (RACK_TRAY_BASE[kind] !== undefined) return RACK_TRAY_BASE[kind] + slot;
  return amsId * 4 + slot;
}

function vtList(st) {
  const v = st?.vt_tray;
  return Array.isArray(v) ? v : (v ? [v] : []);
}

/** Whether the printer is a rack printer: a rack AMS, or an external input 247-253. */
export function isRackPrinter(st) {
  if ((st?.ams || []).some((u) => isRackType(unitAmsType(num(u?.id) ?? -1, u?.ams_type)))) return true;
  return vtList(st).some((t) => { const id = num(t?.id); return id !== null && id >= RACK_EXTERNAL_FIRST && id < 254; });
}

// The letter goes by the unit's own number, as on the printer's screen: an H2C with units 0 and 2 has an AMS A and an AMS C.
const unitLetter = (id) => LETTERS[id >= 128 ? id - 128 : id] || String((id >= 128 ? id - 128 : id) + 1);

function unitLabel(ht, kind, letter) {
  if (kind === 6) return 'AMS 3H';
  if (kind === 7) return 'AMS-B';
  return (ht ? 'HT' : 'AMS') + '-' + letter;
}

/** AMS units and their slots, each slot with a unique code and its global tray id. */
export function filamentUnits(st) {
  const m = st?.ams_extruder_map || {};
  const tnow = num(st?.tray_now);
  return (st?.ams || []).map((u, i) => {
    const id = num(u?.id) ?? i;
    const kind = unitAmsType(id, u?.ams_type);
    const ht = !!u?.is_ams_ht || kind === 4;
    const letter = isRackType(kind) ? 'A' : unitLetter(id);
    const e = m[String(id)] ?? m[id];
    const mt = String(u?.module_type || '').toLowerCase();
    return {
      id,
      kind,
      ht,
      letter,
      label: unitLabel(ht, kind, letter),
      side: e === 0 ? 'R' : e === 1 ? 'L' : '',
      humidity: num(u?.humidity),
      temp: num(u?.temp),
      // The AMS 3H dries two of its slots; the engine sends it as a zone.
      canDry: !!st?.supports_drying && (!!u?.is_ams_ht || ['n3f', 'n3s'].includes(mt) || kind === 6),
      drying: (Number(u?.dry_status) || 0) !== 0,
      dryFilament: u?.dry_filament || '',
      dryTarget: u?.dry_target_temp || null,
      dryerSlots: Array.isArray(u?.dryer_slots) ? u.dryer_slots.map(num).filter((x) => x !== null) : [],
      dryerHumidity: num(u?.dryer_humidity),
      dryerTemp: num(u?.dryer_temp),
      slots: (u?.tray || []).map((t, j) => {
        const slot = num(t?.id) ?? j;
        const trayId = globalTrayId(id, slot, kind);
        return {
          n: slot + 1,
          code: ht ? `HT-${letter}` : isRackType(kind) ? String(slot + 1) : `${letter}${slot + 1}`,
          name: ht ? `HT-${letter}` : isRackType(kind) ? `${unitLabel(ht, kind, letter)} slot ${slot + 1}` : `${letter}${slot + 1}`,
          // An AMS-B holds and reads its spools; the filament is pushed in by hand.
          byHand: kind === 7,
          amsId: id,
          trayIdx: slot,
          trayId,
          type: t?.tray_type || '',
          color: hex(t?.tray_color),
          remain: (t?.remain != null && t.remain >= 0) ? t.remain : null,
          empty: !t?.tray_type,
          active: tnow === trayId,
          raw: t || {}
        };
      })
    };
  });
}

/**
 * The external spool inputs. On a rack printer each input keeps its own id
 * (247-255) and is named for the hotend it feeds; only inputs with a spool
 * show, since the rack has nine. Otherwise the first input is 254 and the
 * second 255, as before.
 */
export function filamentExternals(st) {
  const arr = vtList(st);
  const tnow = num(st?.tray_now);
  if (isRackPrinter(st)) {
    const seen = new Set();
    const out = [];
    for (const t of arr) {
      const id = num(t?.id);
      if (id === null || id < RACK_EXTERNAL_FIRST || id > 255 || seen.has(id) || !t?.tray_type) continue;
      seen.add(id);
      out.push({
        n: out.length + 1,
        code: `Ext H${255 - id + 1}`,
        byHand: true,
        amsId: 255,
        trayIdx: externalSlotIndex(id),
        raw: t,
        trayId: id,
        type: t.tray_type,
        color: hex(t.tray_color),
        remain: (t.remain != null && t.remain >= 0) ? t.remain : null,
        empty: false,
        // 255 is also "nothing loaded" in tray_now, so it marks no input here.
        active: tnow !== 255 && tnow === id
      });
    }
    return out.sort((a, b) => b.trayId - a.trayId).map((e, i) => ({ ...e, n: i + 1 }));
  }
  const dual = (st?.nozzles?.length || 0) > 1;
  return arr.slice(0, 2).map((t, i) => ({
    n: i + 1,
    code: dual ? (i === 0 ? 'Ext-L' : 'Ext-R') : 'Ext',
    amsId: 255,
    trayIdx: i,
    raw: t || {},
    trayId: i === 0 ? 254 : 255,
    type: t?.tray_type || '',
    color: hex(t?.tray_color),
    remain: (t?.remain != null && t.remain >= 0) ? t.remain : null,
    empty: !t?.tray_type,
    active: tnow === (i === 0 ? 254 : 255)
  }));
}

// ---- hotends --------------------------------------------------------------
//
// Bambu's nozzle hardware code is <family><flow><material>, as Bambu Studio and
// OrcaSlicer read it (DevNozzleSystem s_parse_nozzle_type): the 2nd character
// is the flow and the last two digits the material. HS01 is a standard-flow
// hardened steel nozzle, HH01 the high-flow one, and HT01 the H3C's TPU
// 2.85 mm hotend.

const NOZZLE_FLOW = {
  S: ['Std', 'Standard'],
  A: ['Std', 'Standard'],
  X: ['Std', 'Standard'],
  H: ['HF', 'High-Flow'],
  E: ['HF', 'High-Flow'],
  U: ['TPU HF', 'TPU High-Flow'],
  B: ['E3D HF', 'E3D High-Flow'],
  T: ['TPU 2.85', 'TPU 2.85 mm']
};
const NOZZLE_MATERIAL = { '00': 'Stainless Steel', '01': 'Hardened Steel', '05': 'Tungsten Carbide' };

/** A four-character nozzle code read as Bambu Studio does, or null for any other string. */
export function parseNozzleCode(code) {
  const c = String(code || '').trim().toUpperCase();
  const m = /^[A-Z]([A-Z])(\d\d)$/.exec(c);
  if (!m) return null;
  const f = NOZZLE_FLOW[m[1]];
  return {
    code: c,
    flow: f ? f[0] : '',
    flowLong: f ? f[1] : '',
    material: NOZZLE_MATERIAL[m[2]] || '',
    hf: m[1] === 'H' || m[1] === 'E' || m[1] === 'B',
    tpu285: m[1] === 'T'
  };
}

// A filament colour that is really there: RRGGBB or RRGGBBAA with a visible alpha.
const solid = (c) => {
  const s = String(c || '');
  if (/^[0-9a-f]{8}$/i.test(s) && s.slice(6).toLowerCase() === '00') return '';
  return hex(s);
};

const TEMP_STATES = ['idle', 'heating', 'keeping', 'cooling'];

// The H3C's per-hotend "stat" word (Bambu Studio ParseV2_0): bits 3-4 are the
// heater state, and bit 5 or bits 6-8 mean filament is loaded in the hotend.
function statFlags(stat) {
  const s = num(stat);
  if (s === null) return { temp: null, loaded: null };
  return { temp: TEMP_STATES[(s >> 3) & 3], loaded: ((s >> 5) & 1) === 1 || ((s >> 6) & 7) !== 0 };
}

/**
 * The H3C's rack as Bambu Studio and OrcaSlicer draw it: one position per
 * hotend, each with the spool that feeds it and the hotend itself.
 *
 * The spool for a hotend is picked as Studio picks it
 * (DevNozzleSystemParser::sTraverseBindAmsSlot, ported in the OrcaSlicer fork
 * as DevNozzleSystem::GetBindAmsSlot):
 *   1. the spool feeding it now (the engine's slot_now), unless that spool's
 *      unit is one the hotend is bound to and the hotend holds no filament;
 *   2. else the rack AMS slot with the same number, when the unit has one slot
 *      per hotend, except for a TPU 2.85 hotend;
 *   3. else its own external input, 255 - position.
 *
 * Returns null when the printer is not a rack printer or reports no hotend
 * positions, so the panel keeps its unit and External view.
 */
export function filamentRack(st) {
  if (!isRackPrinter(st)) return null;
  const nozzles = (st?.nozzle_rack || []).filter((n) => num(n?.addr_id) !== null && num(n.addr_id) >= 0);
  if (!nozzles.length) return null;
  const count = Math.max(...nozzles.map((n) => num(n.addr_id))) + 1;
  const tnow = num(st?.tray_now);

  const units = filamentUnits(st);
  const rackUnit = units.find((u) => isRackType(u.kind) && u.slots.length === count) || null;

  const byTray = new Map();
  for (const u of units) for (const s of u.slots) byTray.set(s.trayId, { ...s, ext: false, unitId: u.id });
  for (const t of vtList(st)) {
    const id = num(t?.id);
    if (id === null || id < RACK_EXTERNAL_FIRST || id > 255 || byTray.has(id)) continue;
    byTray.set(id, {
      code: 'Ext',
      amsId: 255,
      trayIdx: externalSlotIndex(id),
      trayId: id,
      unitId: id,
      type: t?.tray_type || '',
      color: hex(t?.tray_color),
      remain: (t?.remain != null && t.remain >= 0) ? t.remain : null,
      empty: !t?.tray_type,
      ext: true,
      byHand: true,
      raw: t || {}
    });
  }

  const dryerSlots = rackUnit && Array.isArray(rackUnit.dryerSlots) ? rackUnit.dryerSlots : [];
  const positions = [];
  for (let addr = 0; addr < count; addr++) {
    const here = nozzles.filter((n) => num(n.addr_id) === addr);
    // A hotend on the toolhead reports a low id and keeps its home position.
    const n = here.find((x) => num(x.id) !== null && num(x.id) < 16) || here[0] || null;
    const flags = statFlags(n?.stat);
    const code = parseNozzleCode(n?.nozzle_type);

    let spool = null;
    const now = num(n?.slot_now);
    if (now !== null && byTray.has(now)) {
      const cand = byTray.get(now);
      const bound = Array.isArray(n?.bind_ams) && n.bind_ams.map(num).includes(cand.unitId);
      if (!bound || flags.loaded) spool = cand;
    }
    if (!spool && rackUnit && !code?.tpu285) {
      const s = rackUnit.slots.find((x) => x.trayIdx === addr);
      if (s) spool = byTray.get(s.trayId) || null;
    }
    if (!spool) spool = byTray.get(255 - addr) || null;

    positions.push({
      pos: addr + 1,
      addr,
      spool: spool ? { ...spool, active: tnow !== 255 && tnow === spool.trayId } : null,
      // Studio draws a solid feed line only when the hotend holds filament.
      feeding: !!spool && !spool.empty && flags.loaded !== false,
      inDryer: dryerSlots.includes(addr),
      nozzle: n
        ? {
            id: num(n.id),
            taken: num(n.id) !== null && num(n.id) < 16,
            diameter: n.nozzle_diameter || '',
            code: code?.code || String(n.nozzle_type || ''),
            flow: code?.flow || '',
            flowLong: code?.flowLong || '',
            material: code?.material || '',
            color: solid(n.filament_color),
            currentTemp: num(n.current_temp),
            targetTemp: num(n.target_temp),
            maxTemp: num(n.max_temp),
            tempState: flags.temp,
            printTimeS: num(n.print_time_s),
            switchCount: num(n.switch_count)
          }
        : null
    });
  }

  // OrcaSlicer staggers the positions over two rows (even numbers on top) so
  // each feed line drops past the other row; the dryer box wraps its
  // positions when they sit next to each other on one row.
  const rowOf = (p) => (p % 2 === 0 ? 1 : 2);
  const dry = positions.filter((p) => p.inDryer);
  let dryerBox = null;
  if (dry.length) {
    const row = rowOf(dry[0].pos);
    const from = Math.min(...dry.map((p) => p.pos));
    const to = Math.max(...dry.map((p) => p.pos));
    const gap = positions.some((p) => !p.inDryer && rowOf(p.pos) === row && p.pos > from && p.pos < to);
    if (dry.every((p) => rowOf(p.pos) === row) && !gap) dryerBox = { row, from, to };
  }

  return {
    unit: rackUnit,
    positions,
    dryer: dry.length
      ? { humidity: rackUnit?.dryerHumidity ?? null, temp: rackUnit?.dryerTemp ?? null, box: dryerBox }
      : null,
    taken: positions.find((p) => p.nozzle?.taken) || null
  };
}

// True when a filament colour is dark enough that a spool card's label needs
// light text. Takes #RRGGBB or #RRGGBBAA; anything else counts as light.
export function isDarkColor(hex) {
  const m = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(String(hex || '').trim());
  if (!m) return false;
  const v = parseInt(m[1], 16);
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255);
  return L < 0.12;
}
