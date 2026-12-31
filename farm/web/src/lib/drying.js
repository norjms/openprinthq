// What an AMS can dry and for how long. The phone app has the same values (backend/app/services/phone_controls.py, DRY).
// SPDX-License-Identifier: AGPL-3.0-or-later

// Degrees and hours in an AMS 2 Pro, then in an AMS HT.
const DRY = {
  PLA: [45, 45, 12, 12], PETG: [65, 65, 12, 12], TPU: [65, 75, 12, 18], ABS: [65, 80, 12, 8], ASA: [65, 80, 12, 8],
  PA: [65, 85, 12, 12], PC: [65, 80, 12, 8], PVA: [65, 85, 12, 18]
};
export const DRY_MIN = 45;
/** The hottest a unit gets: 85 °C in an AMS HT, 65 °C in the others. unit: one of filamentSlots.js, filamentUnits. */
export const dryMax = (unit) => (unit?.ht ? 85 : 65);

/** What drying starts on: { filament, temp, hours } for the coolest filament in the unit, since a PLA spool softens at PETG's
 *  temperature. */
export function drySuggest(unit) {
  const at = unit?.ht ? 1 : 0;
  const held = (unit?.slots || []).filter((s) => !s.empty).map((s) => String(s.type).toUpperCase().split(/[- ]/)[0]).filter((m) => DRY[m]);
  const m = held.sort((a, b) => DRY[a][at] - DRY[b][at])[0] || 'PLA';
  return { filament: m, temp: DRY[m][at], hours: DRY[m][at + 2] };
}
