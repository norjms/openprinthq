// OpenPrintHQ Farm, how a maintenance task reads on the printer page.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engine says whether a task is due (is_due) or close (is_warning). Tasks
// count either print hours or days: a day-based task's interval_hours holds
// days and its hours_until_due is always 0, so it is read from days_until_due.

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

export const isDays = (it) => it?.interval_type === 'days';

/** 'due', 'soon' or 'ok' for one task. */
export function maintStatus(it) {
  if (typeof it?.is_due === 'boolean') {
    if (it.is_due) return 'due';
    return it.is_warning ? 'soon' : 'ok';
  }
  // An engine without the flags: work it out from what is left.
  const interval = num(it?.interval_hours) || 1;
  const left = num(isDays(it) ? it?.days_until_due : it?.hours_until_due);
  if (!Number.isFinite(left) || left <= 0) return 'due';
  if (left <= interval * 0.1) return 'soon';
  return 'ok';
}

/** "12h left" or "4d left". */
export function leftText(it) {
  if (isDays(it)) {
    const d = num(it?.days_until_due);
    return `${Number.isFinite(d) ? Math.max(0, Math.ceil(d)) : 0}d left`;
  }
  const h = num(it?.hours_until_due);
  return `${Number.isFinite(h) ? Math.max(0, Math.round(h)) : 0}h left`;
}

/** "every 30h" or "every 30d". */
export function everyText(it) {
  const n = num(it?.interval_hours);
  const v = Number.isFinite(n) ? +n.toFixed(1) : '?';
  return `every ${v}${isDays(it) ? 'd' : 'h'}`;
}

/** Where the print-hours come from, in a few words. */
export function hoursSourceText(ov) {
  if (ov?.print_hours_source !== 'printer') return 'counted by the hub';
  if (ov.print_hours_reported_by === 'moonraker') return 'from Klipper';
  if (ov.print_hours_reported_by === 'bambu_hotends') return 'from its hotends';
  return 'from the printer';
}

/** The longer note for the hours' tooltip. */
export function hoursSourceTitle(ov) {
  if (ov?.print_hours_source === 'printer') {
    return ov.print_hours_reported_by === 'bambu_hotends'
      ? "The printer's own count: the print time its hotends report."
      : "The printer's own count: its print job history.";
  }
  return "The hub's count of time printing since the printer was added. This printer does not report its own.";
}
