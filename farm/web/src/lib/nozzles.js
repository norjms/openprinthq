// The nozzles of a printer in words, as the engine numbers them: on a Bambu printer with two, 0 is the right
// (main) extruder and 1 the left.
// SPDX-License-Identifier: AGPL-3.0-or-later
export const MATERIALS = [['hardened_steel', 'Hardened steel'], ['stainless_steel', 'Stainless steel'], ['tungsten_carbide', 'Tungsten carbide'],
  ['brass', 'Brass'], ['E3D', 'E3D'], ['undefine', 'Other']];
export const VOLUMES = ['Standard', 'High Flow', 'TPU High Flow', 'TPU285', 'E3D High Flow', 'Hybrid', 'Extra High Flow'];
const SIZES = [0.2, 0.25, 0.4, 0.5, 0.6, 0.8, 1, 1.2];
export const sizesWith = (d) => (d && !SIZES.includes(d) ? [...SIZES, d].sort((a, b) => a - b) : SIZES);
export function nozzleName(n, count) {
  if (n.position === 'left') return 'Left nozzle';
  if (n.position === 'right') return 'Right nozzle';
  return count > 1 ? `Toolhead ${n.extruder_index + 1}` : 'Nozzle';
}
/** The hotends in the toolhead with their side, the left one first as you stand in front of the printer. */
export function withSides(list) {
  if (list.length !== 2) return list.map((n) => ({ ...n, side: '' }));
  return list.map((n) => ({ ...n, side: Number(n.id) === 1 ? 'Left' : 'Right' })).sort((a, b) => Number(b.id) - Number(a.id));
}
