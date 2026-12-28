// What a printer reports as wrong, in plain words, for every kind of printer.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words come from the hub (GET /api/farm/alarms, docs/printer-errors.md): it is one app with the farm, so it
// answers on the same address with the same sign-in. If it does not answer, the engine's own alarm feed does, and a
// message that is only a code reads "Unknown error (code ...)". A bare code is never the text.

const SHORT = /\b(HMS|PRINT_ERR|ERR|ERROR|CODE)\b|[_-]/gi;

/** Whether a message says something besides its code. */
export function readable(text) {
  const words = String(text || '').replace(/\b(?=\w*\d)[0-9A-Fa-fx_-]{3,}\b/g, ' ').replace(SHORT, ' ').match(/[A-Za-z]{3,}/g) || [];
  return words.length >= 2;
}

/** One alarm as a card shows it, from the hub (title, detail, action) or straight from the engine (message only). */
export function fromAlarm(a) {
  const code = 'error_code' in a ? a.error_code : (a.full_code || (/\d/.test(a.code || '') ? a.code : null));
  const title = a.title || (readable(a.message) ? a.message : code ? `Unknown error (code ${code})` : 'The printer reports an error');
  return {
    id: a.id, printerId: a.printer_id, source: a.source, kind: a.code || '', severity: a.severity || 'serious', since: a.first_seen || '',
    clearsItself: a.clears_itself ?? null,      // null: it always waits for somebody
    clearCode: a.auto_clear_code || a.code || '',      // what the engine picks it by
    stopsNothing: !!a.auto_clear_code && a.auto_clear_code !== a.code,      // by its full code: an alert that stops no print
    title, code: code && !title.includes(code) ? code : null,
    more: [a.detail, a.action || (a.title ? null : readable(a.message) ? null : "Look at the printer's screen.")].filter(Boolean).join(' ')
  };
}

/** Fatal and serious before warnings, and the newest first within each, as the hub orders them. */
export function ordered(list) {
  const warn = (x) => (x.severity === 'warning' ? 1 : 0);
  return [...list].sort((a, b) => warn(a) - warn(b) || String(b.since).localeCompare(String(a.since)));
}

/** The alarm that explains the printer's state, or null: anything while it is paused, what is serious while it is not
 *  printing, and only what is fatal while it prints. The same rule as the hub (services/printer_status.py). */
export function errorOf(state, list) {
  const s = String(state || '').toLowerCase();
  if (/pause|attention/.test(s)) return list?.[0] || null;
  const busy = /run|print|prepare|slic|heat/.test(s);
  return (list || []).find((x) => x.severity === 'fatal' || (x.severity === 'serious' && !busy)) || null;
}

/** What a printer's label says: displayState(), or Error when an alarm explains why it does not print. A plate that
 *  needs clearing comes first; its menu has the alarms too. */
export function statusOf(plain, live, list) {
  const wrong = live?.connected && plain.key !== 'clear' && errorOf(live.state, list);
  return wrong ? { key: 'error', label: 'Error', tone: 'bad' } : plain;
}

async function get(url) {
  const r = await fetch(url, { credentials: 'include', redirect: 'manual', headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return r.json();
}

/** {printer id: its active alarms, worst and newest first}. Never throws: no answer is no alarms. basePath is where
 *  the farm is served (its own API is under it; the hub's is at the root). */
export async function printerAlarms(basePath = '') {
  let rows = null;
  try { rows = (await get('/api/farm/alarms?state=active')).alarms; } catch { /* no hub: ask the engine */ }
  if (!Array.isArray(rows)) {
    try { rows = await get(basePath + '/api/engine/api/v1/alarms?state=active'); } catch { rows = []; }
  }
  const out = {};
  for (const a of Array.isArray(rows) ? rows : []) (out[a.printer_id] ||= []).push(fromAlarm(a));
  for (const k of Object.keys(out)) out[k] = ordered(out[k]);
  return out;
}

/** Clear a printer's alerts: tell the printer, then take each alert that was shown off the farm's list. A Bambu Lab
 *  printer accepts the clear and reports a standing warning again within seconds, so the first step alone brought them
 *  straight back. If the printer does not answer, its alerts still leave the list. Only a Bambu Lab printer has a clear. */
export async function clearAlarms(api, printerId, list, bambu = true) {
  if (bambu) await api.hmsClear(printerId).catch(() => {});
  await Promise.all((list || []).filter((a) => a.id != null).map((a) => api.alarmDismiss(a.id)));
}
