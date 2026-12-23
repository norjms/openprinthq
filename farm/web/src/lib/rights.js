// What the signed-in person may do on this farm, for the pages: they hide or disable what the server would refuse.
// The server decides (control-plane rights.js); this only keeps buttons that cannot work out of the way.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
//   queue    send work: files, slicing, jobs, projects
//   control  printers, plates, filament slots, maintenance, settings
//   spools   control, or the hub's permission to adjust stock
//   owner    accounts, keys of the engine's own, adding and removing printers
//
// In markup, data-needs="control" hides an element from someone without control, and data-lacks="control" shows it
// only to them (app.css). Where a whole panel is worth seeing but not using, wrap it in Locked.svelte.
import { writable } from 'svelte/store';

export const NEEDS = ['queue', 'control', 'spools', 'owner'];
const KEPT = 'ophq-rights';

/** { queue, control, spools, owner } for what /api/me answered. A farm that does not say (an older one) lets the
 *  server decide: nothing is hidden. */
export function allowed(me) {
  const owner = !me?.team || !!me?.isOwner;
  const r = me?.rights;
  if (!Array.isArray(r) || owner) return { queue: true, control: true, spools: true, owner };
  const control = r.includes('control');
  return { queue: r.includes('queue'), control, spools: control || r.includes('inventory'), owner: false };
}

/** Is this someone an owner has not picked any printers for yet? They watch nothing and send nothing until then. */
export const withoutPrinters = (me) => !!me?.team && !me?.isOwner && Array.isArray(me?.printerAccess) && me.printerAccess.length === 0;

/** The names of the marks on <html> that app.css goes by. */
export const marks = (can) => NEEDS.filter((n) => !can[n]).map((n) => 'may-not-' + n);

// What it was on the last page, so buttons do not appear for a moment on the next one.
function kept() {
  try { return JSON.parse(sessionStorage.getItem(KEPT)) || null; } catch { return null; }
}

export const can = writable(kept() || allowed(null));

can.subscribe((now) => {
  if (typeof document === 'undefined') return;
  const on = marks(now);
  for (const n of NEEDS) document.documentElement.classList.toggle('may-not-' + n, on.includes('may-not-' + n));
});

/** Called with every answer of /api/me (api.js). */
export function learnRights(me) {
  if (!me?.hasAccount) return;
  const now = allowed(me);
  try { sessionStorage.setItem(KEPT, JSON.stringify(now)); } catch { /* private window */ }
  can.set(now);
}
