// The label sizes the hub draws and the address of the file. Sizes are width by height in mm.
// SPDX-License-Identifier: AGPL-3.0-or-later
export const LABEL_SIZES = [['62x29', '62 x 29 mm (Brother DK-11209)'], ['50x30', '50 x 30 mm'], ['40x30', '40 x 30 mm'], ['50x25', '50 x 25 mm'], ['57x32', '57 x 32 mm (Dymo 11354)'],
  ['62x100', '62 x 100 mm (Brother DK-11202)'], ['100x150', '100 x 150 mm'], ['sheet', 'Letter sheet of 30 (Avery 5160)'], ['own', 'Another size']];
const side = (v) => { const n = Math.round(Number(v) * 10) / 10; return Number.isFinite(n) && n >= 12 && n <= 210 ? String(n) : null; };
/** The hub's name for the file: 'pdf_50x30', 'png_40x30', 'pdf_avery5160'. null when the size can't be printed. */
export function labelFormat(size, w, h, as) {
  if (size === 'sheet') return as === 'png' ? null : 'pdf_avery5160';
  if (size !== 'own') return `${as}_${size}`;
  const a = side(w), b = side(h);
  return a && b ? `${as}_${a}x${b}` : null;
}
/** The most labels the hub draws in one file. */
export const LABELS_AT_ONCE = 300;
/** The picked ones in parts the hub takes: one part for each file. */
export const labelParts = (ids) => Array.from({ length: Math.ceil(ids.length / LABELS_AT_ONCE) }, (_, i) => ids.slice(i * LABELS_AT_ONCE, (i + 1) * LABELS_AT_ONCE));
export const labelUrl = (ids, format, copies = 1, kind = 'spool') => '/api/mobile/v1/labels/file?targets=' + ids.map((id) => kind + ':' + id).join(',') + '&format=' + format + '&copies=' + Math.min(20, Math.max(1, Math.round(Number(copies)) || 1));
