// Alerts a printer clears by itself, in words. The engine does the clearing and decides which alerts can be picked
// (GET and PUT /printers/{id}/auto-clear, its services/auto_clear.py).
// SPDX-License-Identifier: AGPL-3.0-or-later

/** The first sentence of an alert, as its title: the printer's own text, without its closing advice. */
export function alertTitle(message) {
  return String(message || '').trim().split(/(?<=[.!?])\s+|;\s+/)[0].replace(/[.;,\s]+$/, '') || 'An alert';
}

/** An engine time (UTC without a zone) as a Date. */
export const when = (v) => (v ? new Date(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : v + 'Z') : null);

/** What came of one pause. clock says a Date as this person reads it, word
 *  goes before it. */
export function clearedText(e, clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), word = 'at') {
  const at = when(e?.at);
  const head = `"${alertTitle(e?.message)}" paused the print${at ? ` ${word} ${clock(at)}` : ''}.`;
  const why = String(e?.why || '').replace(/([^.!?])$/, '$1.');
  if (e?.result === 'went_on') return `${head} OpenPrintHQ cleared it and the print went on.`;
  if (e?.result === 'trying') return `${head} OpenPrintHQ is clearing it now.`;
  if (e?.result === 'ended') return `${head} OpenPrintHQ tried to clear it, then the print ended.`;
  if (e?.result === 'gave_up') return `${head} OpenPrintHQ tried ${e.tries} times to clear it and stopped. It waits for you.`;
  return `${head} OpenPrintHQ left it for you. ${why}`.trim();
}

/** What was done in the print a printer is on now, newest first: events of that job from the last day. */
export function inThisPrint(recent, job, now = Date.now()) {
  if (!job) return [];
  return (recent || []).filter((e) => e.job === job && now - (when(e.at)?.getTime() || 0) < 24 * 3600e3);
}

/** The choices that are on or that this printer has reported come first, the others behind "More alerts". */
export function sortChoices(choices) {
  const near = (c) => c.on || c.seen > 0;
  return { first: (choices || []).filter(near), more: (choices || []).filter((c) => !near(c)) };
}
