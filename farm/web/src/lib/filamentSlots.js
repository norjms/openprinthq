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

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const RACK_TRAY_BASE = { 6: 28, 7: 37 };
const AMS_LITE_MIXED_BASE = 24;
const AMS3H_UNIT_ID = 32;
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

/** A unit's AMS type: its ams_type when set, else from the id (128+ AMS-HT, 32 AMS 3H, else AMS). */
export function unitAmsType(amsId, explicit) {
  if (amsId >= 128 && amsId <= 135) return 4;
  const e = num(explicit);
  if (e !== null && e > 0 && e <= 7) return e;
  if (amsId >= 128) return 4;
  if (amsId === AMS3H_UNIT_ID) return 6;
  return 1;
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

function unitLabel(u, kind, i) {
  if (kind === 6) return 'AMS 3H';
  if (kind === 7) return 'AMS-B';
  return (u.is_ams_ht || kind === 4 ? 'HT' : 'AMS') + '-' + (LETTERS[i] || i + 1);
}

/** AMS units and their slots, each slot with a unique code and its global tray id. */
export function filamentUnits(st) {
  const m = st?.ams_extruder_map || {};
  const tnow = num(st?.tray_now);
  return (st?.ams || []).map((u, i) => {
    const id = num(u?.id) ?? i;
    const kind = unitAmsType(id, u?.ams_type);
    const letter = LETTERS[i] || String(i + 1);
    const e = m[String(id)] ?? m[id];
    const mt = String(u?.module_type || '').toLowerCase();
    return {
      id,
      kind,
      letter,
      label: unitLabel(u || {}, kind, i),
      side: e === 0 ? 'R' : e === 1 ? 'L' : '',
      humidity: num(u?.humidity),
      temp: num(u?.temp),
      canDry: !!st?.supports_drying && (!!u?.is_ams_ht || ['n3f', 'n3s'].includes(mt)),
      drying: (Number(u?.dry_status) || 0) !== 0,
      dryFilament: u?.dry_filament || '',
      dryTarget: u?.dry_target_temp || null,
      slots: (u?.tray || []).map((t, j) => {
        const slot = num(t?.id) ?? j;
        const trayId = globalTrayId(id, slot, kind);
        return {
          n: slot + 1,
          code: `${letter}${slot + 1}`,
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
    trayId: i === 0 ? 254 : 255,
    type: t?.tray_type || '',
    color: hex(t?.tray_color),
    remain: (t?.remain != null && t.remain >= 0) ? t.remain : null,
    empty: !t?.tray_type,
    active: tnow === (i === 0 ? 254 : 255)
  }));
}
