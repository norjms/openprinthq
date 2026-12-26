// SPDX-License-Identifier: AGPL-3.0-or-later
// The slot window's two lists, the maker and then the filament, from what the farm has for the printer
// (GET /api/filaments/slots): [{ id, title, vendor, type, low, high, own }].

// What there is to pick when the farm can't be asked: a plain filament of each material, as Bambu Lab's printers know them.
export const PLAIN = [
  ['PLA', 'GFL99', 190, 240], ['PETG', 'GFG99', 220, 270], ['ABS', 'GFB99', 240, 280], ['ASA', 'GFB98', 240, 280],
  ['TPU', 'GFU99', 200, 250], ['PC', 'GFC99', 260, 300], ['PA', 'GFN99', 260, 300], ['PVA', 'GFS99', 190, 250]
].map(([type, id, low, high]) => ({ id, title: `Generic ${type}`, vendor: 'Generic', type, low, high, own: false }));

/** The makers, in the list's own order: Generic, then by name. */
export const makers = (list) => [...new Set(list.map((f) => f.vendor))];

/** A filament's name without its maker, who is picked already. */
export function shortTitle(f) {
  for (const v of [f.vendor, f.vendor.split(' ')[0]]) if (f.title.toLowerCase().startsWith(v.toLowerCase() + ' ')) return f.title.slice(v.length + 1);
  return f.title;
}
export const ofMaker = (list, vendor) => list.filter((f) => f.vendor === vendor);

/** The entry for what is in a slot now, or null. Two filaments can share an id; then the name the spool's tag gives decides. */
export function currentOf(list, tray) {
  const same = list.filter((f) => f.id === tray?.tray_info_idx);
  const said = String(tray?.tray_sub_brands || '').toLowerCase();
  return same.find((f) => said && f.title.toLowerCase().endsWith(said)) || same.find((f) => f.type === tray?.tray_type) || same[0] || null;
}

/** The filament to start on when a maker is picked: the same material as before, else the maker's first. */
export function firstOf(list, vendor, type) {
  const theirs = ofMaker(list, vendor);
  return theirs.find((f) => f.type === type) || theirs.find((f) => f.type.split('-')[0] === String(type || '').split('-')[0]) || theirs[0] || null;
}
