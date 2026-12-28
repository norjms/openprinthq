// The objects of a job that are printed, and the ones that are left out.
// SPDX-License-Identifier: AGPL-3.0-or-later

/** The numbers that aren't picked: what the engine is told to leave out. */
export const leftOut = (objects, picked) => (objects || []).filter((o) => !picked.includes(o.id)).map((o) => o.id);

/** What is picked at first. For a waiting job, everything it doesn't leave out already. To print again: what was skipped last
 *  time, or everything when nothing was. */
export function startsPicked(objects, again) {
  const all = objects || [], skipped = all.filter((o) => o.skipped);
  return (again ? (skipped.length ? skipped : all) : all.filter((o) => !o.skipped)).map((o) => o.id);
}
