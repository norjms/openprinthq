// What a printer's tile on the Printers page shows, for each person: its buttons in their order, its parts, the
// panels beside the tiles, and how many tiles fit across a phone.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Kept with the person's appearance (`printerTiles`). A member of a team has no appearance of their own on the
// server, so theirs is kept in the browser.

export const TILE_BUTTONS = [
  { key: 'resume', label: 'Start or resume', icon: 'play' },
  { key: 'pause', label: 'Pause', icon: 'pause' },
  { key: 'stop', label: 'Stop (asks first)', icon: 'stop' },
  { key: 'light', label: 'Light', icon: 'light', off: true },
  { key: 'queue', label: 'Print queue', icon: 'list-queue' },
  { key: 'camera', label: 'Camera, full screen', icon: 'expand' },
  { key: 'remove', label: 'Remove from the farm (asks first)', icon: 'trash' }
];
export const TILE_PARTS = [
  { key: 'model', label: 'Make and model' },
  { key: 'picture', label: 'Camera picture' },
  { key: 'progress', label: 'Progress bar' },
  { key: 'job', label: 'File, time left and layer', off: true },
  { key: 'note', label: 'The note about the printer', off: true }
];
export const SIDE_PANELS = [
  { key: 'clients', label: 'Connected clients' },
  { key: 'firmware', label: 'Firmware' },
  { key: 'connect', label: 'Connect printers on another network' }
];

/** One saved list made whole: known keys only, once each, new ones where the built-in list has them. `hidden` are
 *  the keys switched off; one the person never saw keeps its own default. */
function list(all, raw) {
  const known = all.map((x) => x.key);
  const keys = (v) => (Array.isArray(v) ? [...new Set(v)].filter((k) => known.includes(k)) : []);
  const order = keys(raw?.order);
  const seen = new Set(order);
  known.forEach((k, i) => { if (!seen.has(k)) order.splice(Math.min(i, order.length), 0, k); });
  const off = keys(raw?.hidden);
  return { order, hidden: order.filter((k) => (seen.has(k) ? off.includes(k) : !!all.find((x) => x.key === k).off)) };
}

export function normalizeTiles(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return { buttons: list(TILE_BUTTONS, r.buttons), parts: list(TILE_PARTS, r.parts), panels: list(SIDE_PANELS, r.panels),
           across: r.across === 1 ? 1 : 2 };
}

export const shownIn = (l) => l.order.filter((k) => !l.hidden.includes(k));

/** A list with one key moved up (-1) or down (1). */
export function moved(l, key, by) {
  const order = [...l.order], i = order.indexOf(key), j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return l;
  [order[i], order[j]] = [order[j], order[i]];
  return { ...l, order };
}
/** A list with one key switched on or off. */
export const switched = (l, key) => ({ ...l, hidden: l.hidden.includes(key) ? l.hidden.filter((k) => k !== key) : [...l.hidden, key] });

const KEPT = 'ophq_printer_tiles';
export function browserTiles() {
  try { const v = JSON.parse(localStorage.getItem(KEPT)); return v ? normalizeTiles(v) : null; } catch { return null; }
}
export function keepInBrowser(tiles) { try { localStorage.setItem(KEPT, JSON.stringify(tiles)); } catch { /* storage off */ } }
