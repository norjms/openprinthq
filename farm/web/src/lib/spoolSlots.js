// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Names for the slot a spool is loaded in, as the Filament page shows them,
// and the slots a spool can be assigned to.
//
// The inventory stores a slot as (ams_id, tray_id), the engine's numbering:
//
//   AMS / AMS 2 Pro          ams_id 0-7, tray_id 0-3
//   AMS 3H (the H3C's)       ams_id 32, tray_id 0-8
//   AMS-B (the P3C's)        ams_id 33, tray_id 0-6
//   AMS-HT                   ams_id 128-135, tray_id 0
//   external input           ams_id 255, tray_id = slot index: firmware input
//                            254 is 0, 255 is 1, and a rack printer's 247-253
//                            are 2-8 (backend/app/utils/tray_ids.py)
//   Klipper toolhead         ams_id 255, tray_id = toolhead index (Snapmaker U1)
//
// The printer panel names a rack printer's inputs for the hotend they feed
// (input v feeds hotend 255 - v + 1, "Ext H8" for 248), and a dual-nozzle
// printer's inputs Ext-L (254) and Ext-R (255); these names match it.

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// The printers with a hotend rack: their own unit, and one external input per hotend.
const RACKS = [
  { model: /^(n10|h3c)$/i, unit: 32, name: 'AMS 3H', slots: 9 },
  { model: /^(n11|p3c)$/i, unit: 33, name: 'AMS-B', slots: 7 }
];

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const isBambu = (p) => String(p?.connection_type || 'bambu').toLowerCase() === 'bambu';

const rackOf = (p) => (isBambu(p) ? RACKS.find((r) => r.model.test(String(p?.model || '').trim())) : undefined);
/** A rack printer (the H3C, model code N10, and the P3C, N11): one external input per hotend. */
export const isRackPrinter = (p) => !!rackOf(p);

/** How many toolheads a non-Bambu printer feeds separately (the Snapmaker U1 has four). */
export function toolheadCount(p) {
  if (isBambu(p)) return 0;
  if (/(^|\s)u1$/i.test(String(p?.model || '').trim())) return 4;
  return Math.max(1, num(p?.nozzle_count));
}

/** Firmware input id of an external slot index (inverse of the engine's external_slot_index). */
export const externalInputId = (slot) => (slot === 0 ? 254 : slot === 1 ? 255 : 245 + slot);

/** Slot index of a firmware external input id (254 -> 0, 255 -> 1, 247-253 -> 2-8). */
export const externalSlotIndex = (vt) => (vt === 254 ? 0 : vt === 255 ? 1 : vt - 245);

export function spoolSlotLabel(printer, amsId, trayId) {
  const a = num(amsId);
  const t = num(trayId);
  if (a === 255 || a === 254) {
    if (!isBambu(printer)) return toolheadCount(printer) > 1 ? `toolhead ${t + 1}` : 'extruder';
    const vt = externalInputId(t);
    if (isRackPrinter(printer) || t >= 2) return `Ext H${255 - vt + 1}`;
    if (num(printer?.nozzle_count) > 1) return vt === 254 ? 'Ext-L' : 'Ext-R';
    return 'external spool';
  }
  const rack = RACKS.find((r) => r.unit === a);
  if (rack) return `${rack.name} slot ${t + 1}`;
  if (a >= 128) return `AMS HT ${a - 127}`;
  return `AMS ${LETTERS[a] || a + 1}${t + 1}`;
}

/** The slots a spool can be assigned to on this printer, as { v: "ams:tray", l: label }. */
export function spoolSlotOptions(printer) {
  if (!printer) return [];
  const opt = (a, t) => ({ v: `${a}:${t}`, l: spoolSlotLabel(printer, a, t) });
  if (!isBambu(printer)) {
    const n = toolheadCount(printer);
    if (n <= 1) return [{ v: '255:0', l: 'Extruder' }];
    return Array.from({ length: n }, (_, i) => ({ v: `255:${i}`, l: `Toolhead ${i + 1}` }));
  }
  const out = [];
  const rack = rackOf(printer);
  if (rack) {
    for (let t = 0; t < rack.slots; t++) out.push(opt(rack.unit, t));
    for (let vt = 255; vt > 255 - rack.slots; vt--) out.push(opt(255, externalSlotIndex(vt)));
    return out;
  }
  for (let a = 0; a < 4; a++) for (let t = 0; t < 4; t++) out.push({ v: `${a}:${t}`, l: `AMS ${LETTERS[a]} slot ${t + 1}` });
  for (let h = 0; h < 4; h++) out.push(opt(128 + h, 0));
  if (num(printer?.nozzle_count) > 1) {
    out.push(opt(255, 0), opt(255, 1));
  } else {
    out.push({ v: '255:0', l: 'External spool' });
  }
  return out;
}
