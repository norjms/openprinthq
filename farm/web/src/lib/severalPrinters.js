// Doing one thing on several printers: which can take it now, and what to say about the others.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { filamentUnits, filamentExternals } from '#lib/filamentSlots.js';
import { displayState } from '#lib/printerState.js';

/** The slots a printer can load from: { code, trayId, type, color }. An empty slot is left out, and one that is fed by hand (an AMS-B, an
 * external spool on a rack printer). */
export const loadSlots = (live) => [...filamentUnits(live).flatMap((u) => u.slots), ...filamentExternals(live)]
  .filter((s) => !s.empty && !s.byHand).map(({ code, name, trayId, type, color }) => ({ code: name || code, trayId, type, color }));

/** Why a printer cannot do `what` ('load', 'unload' or 'command') now, or '' when it can. */
export function whyNot(p, what) {
  const s = displayState(p.id, p.live);
  if (!p.live?.connected) return s.key === 'checking' ? 'Checking' : 'Offline';
  if (s.key === 'printing') return 'Printing';
  if (s.key === 'paused') return 'In a paused print';
  if (what === 'command') return p.controls?.gcode === false ? 'Takes no commands' : '';
  if (p.vendor !== 'bambu') return 'Has no load or unload of its own here. Use its macro under Send a command.';
  return what === 'load' && !loadSlots(p.live).length ? 'Nothing in its slots' : '';
}

/** The same slot on each printer that has it: { id: trayId }. */
export function sameSlot(printers, code) {
  const out = {};
  for (const p of printers) { const s = loadSlots(p.live).find((x) => x.code === code); if (s) out[p.id] = s.trayId; }
  return out;
}

/** Runs `act(printer)` for every printer at once. Answers { id: { ok, text } }. */
export async function onEach(printers, act, done) {
  const r = await Promise.allSettled(printers.map((p) => act(p)));
  return Object.fromEntries(printers.map((p, i) => [p.id, r[i].status === 'fulfilled'
    ? { ok: true, text: done } : { ok: false, text: r[i].reason?.message || 'The printer did not take it.' }]));
}
