// Where a spool can be kept: the shelves, cabinets and dry boxes someone made, from the hub's tree of locations.
const SLOTS = ['printer', 'ams', 'ams_slot', 'external'];
const isSlot = (l) => l.printer_id != null || SLOTS.includes(l.kind);
/** Stands for the place a spool has when it is not one of yours, such as a name typed by hand. */
export const KEEP = 'keep';

const flat = (tree, depth = 0) => (tree || []).flatMap((l) => [{ ...l, depth }, ...flat(l.children, depth + 1)]);
export const ownPlaces = (tree) => flat(tree).filter((l) => !isSlot(l) && l.code);

/** What "Where does it go?" starts on for a spool that leaves its printer: the code of the place it has, KEEP when that is not
 *  in your list, null when someone has to pick one, '' when there is none to pick. */
export function placeToStart(tree, spool) {
  const at = String(spool.location || '').trim().toLowerCase(), all = flat(tree), mine = ownPlaces(tree);
  const same = (l) => (spool.location_id != null && l.id === spool.location_id) || (at && String(l.name).trim().toLowerCase() === at);
  const hit = mine.find(same);
  if (hit) return hit.code;
  if (at && !all.some((l) => isSlot(l) && same(l))) return KEEP;
  return mine.length ? null : '';
}
