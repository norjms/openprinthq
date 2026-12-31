// SPDX-License-Identifier: AGPL-3.0-or-later
// What the pages that look back at prints share (Statistics, Print reports), so they count and say the same.

const s = (v) => String(v || '').toLowerCase();
export const isDone = (v) => /complete|finish|success|done/.test(s(v));
export const isCanceled = (v) => /cancel|stop|skip/.test(s(v));
export const isFailed = (v) => /fail|abort|error/.test(s(v));

/** Of the prints that ended by themselves, how many came out, in whole percent. A canceled print says nothing about the
 *  printer, so it counts for neither side: the same rule in the phone app and in Shop, Reports. null without any. */
export function successRate(done, failed) {
  return done + failed > 0 ? Math.round((done / (done + failed)) * 100) : null;
}

/** The start of a day someone picked ("2026-12-01") by their own clock. A plain new Date() reads it as London time. */
function day(text, plus = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3] + plus) : null;
}
/** [from, until) for two picked days, both included. A side left empty: this month's first day, or the end of today. */
export function pickedDays(from, to, now = new Date()) {
  return [day(from) || new Date(now.getFullYear(), now.getMonth(), 1),
    day(to, 1) || new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)];
}

// The words for why a print failed: the engine keeps a short key.
const REASONS = {
  adhesionFailure: 'Did not stick to the plate', spaghettiDetached: 'Came loose and turned to spaghetti', layerShift: 'Layer shift',
  cloggedNozzle: 'Clogged nozzle', filamentRunout: 'Filament ran out', warping: 'Warped', stringing: 'Stringing', underExtrusion: 'Too little filament came out',
  powerFailure: 'Power went out', userCancelled: 'Canceled by someone', noStatusUpdate: 'The printer never said how it ended',
  killSwitch: 'Stopped: nobody had allowed this print', other: 'Other', unknown: 'No reason given'
};
export function reasonText(key) {
  if (!key) return REASONS.unknown;
  if (REASONS[key]) return REASONS[key];
  const t = String(key);
  // A key this page doesn't know still reads as words ("bedNotLevel"). Anything with a space already is words.
  return /^[a-z]+([A-Z][a-z]+)+$/.test(t) ? t.replace(/([A-Z])/g, (c) => ' ' + c.toLowerCase()).replace(/^./, (c) => c.toUpperCase()) : t;
}

/** Every color of a print: the engine keeps them as "#FF0000,#00FF00", some with their transparency at the end. */
export function colorsOf(text) {
  return String(text || '').split(',').map((c) => c.trim()).filter((c) => /^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c))
    .map((c) => '#' + c.replace('#', '').slice(0, 6)).filter((c, i, all) => all.indexOf(c) === i);
}
