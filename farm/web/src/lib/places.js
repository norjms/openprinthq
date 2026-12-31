// Where spools are kept: the shelves and dry boxes someone made, and the slots the farm made for its printers.
// SPDX-License-Identifier: AGPL-3.0-or-later
export const PLACE_KINDS = [['storage', 'Shelf, cabinet or bin'], ['drybox', 'Dry box'], ['other', 'Something else']];
export const kindName = (k) => PLACE_KINDS.find(([v]) => v === k)?.[1] ?? 'Something else';

const SLOTS = ['printer', 'ams', 'ams_slot', 'external'];
/** A place that belongs to a printer. The farm makes those itself. */
export const isSlot = (l) => l.printer_id != null || SLOTS.includes(l.kind);

/** Your own places, each one under the place it is in, with how deep it is ({ ...place, depth, inside }). */
export function ownPlaces(rows) {
  const mine = (rows || []).filter((l) => !isSlot(l)), ids = new Set(mine.map((l) => l.id)), out = [], seen = new Set();
  const walk = (parent, depth, inside) => {
    for (const l of mine) {
      if ((ids.has(l.parent_id) ? l.parent_id : null) !== parent || seen.has(l.id)) continue;
      seen.add(l.id); out.push({ ...l, depth, inside }); walk(l.id, depth + 1, l.name);
    }
  };
  walk(null, 0, '');
  return out;
}

/** What "Where does it go?" starts on for a spool that leaves its printer: { to, kept }. to: the place it has, spelled as in your
 *  list; null when someone has to pick one; '' when there is none to pick. kept: that place when your list doesn't have it. */
export function placeToStart(rows, location) {
  const at = String(location || '').trim(), same = (l) => String(l.name).trim().toLowerCase() === at.toLowerCase();
  const mine = ownPlaces(rows), hit = at && mine.find(same);
  if (hit) return { to: hit.name, kept: '' };
  if (at && !(rows || []).some((l) => isSlot(l) && same(l))) return { to: at, kept: at };
  return { to: mine.length ? null : '', kept: '' };
}

/** Where a place can go: any of your places but itself and what is inside it. */
export function parentsFor(places, id) {
  const under = new Set([id]);
  for (const p of places) if (p.parent_id != null && under.has(p.parent_id)) under.add(p.id); // ownPlaces puts a place before what is in it
  return places.filter((p) => !under.has(p.id));
}

/** The places a spool can sit in at each printer: [{ id, name, gone, slots }]. gone: the printer is no longer in the farm. */
export function slotGroups(rows, printers) {
  const by = new Map();
  for (const l of rows || []) {
    if (l.printer_id == null) continue;
    if (!by.has(l.printer_id)) by.set(l.printer_id, { id: l.printer_id, name: '', gone: false, slots: [], all: [] });
    const g = by.get(l.printer_id);
    g.all.push(l);
    if (l.kind === 'printer') g.name = l.name;
    if (l.kind === 'ams_slot' || l.kind === 'external') g.slots.push(l);
  }
  for (const g of by.values()) {
    const p = (printers || []).find((x) => x.id === g.id);
    g.gone = !p; g.name = p?.name || g.name || `Printer ${g.id}`;
  }
  return [...by.values()].sort((a, b) => a.gone - b.gone || a.name.localeCompare(b.name));
}
