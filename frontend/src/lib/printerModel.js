// The name people know a printer by. Bambu Lab printers report a code of their own (N10 for an H3C); the farm's pages keep
// the same list in farm/web/src/lib/models.js. SPDX-License-Identifier: AGPL-3.0-or-later
const CODES = {
  O1D: 'H2D', O1E: 'H2D Pro', O2D: 'H2D Pro', O1C: 'H2C', O1C2: 'H2C', O1S: 'H2S', C11: 'P1P', C12: 'P1S', C13: 'X1E', 'BL-P001': 'X1C', 'BL-P002': 'X1',
  N7: 'P2S', N6: 'X2D', N9: 'A2L', N10: 'H3C', N11: 'P3C', A11: 'A1', A12: 'A1 Mini', N1: 'A1 Mini', N2S: 'A1', A04: 'A1 Mini'
};
/** A printer's model in words, or nothing when its name says the same. */
export function printerModel(p) {
  const model = CODES[String(p?.model || '').trim().toUpperCase()] || p?.model || '';
  return model.toLowerCase() === String(p?.name || '').toLowerCase() ? '' : model;
}
