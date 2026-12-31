// Removing a printer from the farm, shared by the Printers list, the printer page
// and its Settings popup, so all three say the same thing and treat the engine's
// answers the same way. Works for every brand: the engine removes the record the
// same way whatever the printer is.
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Team members see the printers the owner gave them; only the owner removes printers. */
export function canRemovePrinters(me) {
  if (!me) return true;               // not known yet: the engine still checks
  return !me.team || !!me.isOwner;
}

/** The same people change a printer's settings and see the farm's totals token. */
export const canChangePrinters = canRemovePrinters;

/** The question the confirmation asks, naming the printer. */
export function removeQuestion(name) {
  return `Remove ${printerName(name)} from the farm?`;
}

/** What removing does and does not do, said under the question. */
export const REMOVE_EXPLAINER =
  'It leaves your dashboard, printer groups and the print queue. Its print history and stats are kept, ' +
  'and any jobs queued for it go back to the unassigned pool. Its maintenance log and its smart plug in the farm go ' +
  'with it. Nothing on the printer itself changes, ' +
  'and you can add it again later with Add printer.';

export function printerName(name) {
  const n = String(name ?? '').trim();
  return n || 'this printer';
}

/** The engine's answer, said plainly. A printer that is already gone counts as removed. */
export function removeErrorText(e) {
  const status = e?.status;
  if (status === 403) return 'Only the farm owner can remove printers.';
  if (status === 409) return e?.message || 'The printer is busy. Stop its print, then try again.';
  return e?.message ? `Could not remove the printer: ${e.message}` : 'Could not remove the printer.';
}

/**
 * Removes one printer. Keeps its print history (delete_archives=false in api.deletePrinter).
 * Resolves true when it is gone (including when it was already gone), throws otherwise.
 */
export async function removePrinter(api, id) {
  if (id === undefined || id === null || id === '') throw new Error('no printer to remove');
  try {
    await api.deletePrinter(id);
  } catch (e) {
    if (e?.status === 404) return true;
    throw e;
  }
  return true;
}

/** The list without the removed printer. */
export function withoutPrinter(list, id) {
  return (Array.isArray(list) ? list : []).filter((p) => String(p?.id) !== String(id));
}
