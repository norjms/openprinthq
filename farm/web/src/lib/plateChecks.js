// The hub's plate checks that wait for an answer. With one open, "the plate is clear" answers it too, so that the hub's
// own pages and alerts don't go on asking. One question serves every label on the page for some seconds.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { askHub } from '#lib/hub.js';

let asked = 0, answer = null;
/** { check, reasons } of this printer; check is null when none waits, or the hub doesn't answer. */
export async function plateCheckOf(name, now = Date.now()) {
  if (!answer || now - asked > 10000) { asked = now; answer = askHub('GET', '/api/mobile/v1/plate-checks').catch(() => null); }
  const d = await answer;
  return { check: d?.waiting?.find((c) => c.printer === name) || null, reasons: d?.reasons || null };
}
/** Marks a plate clear and says nothing of the print. Through the hub when there is one, so that its alert closes at once,
 *  else with atEngine. */
export async function clearPlate(name, atEngine) {
  if (name && (await plateCheckOf(name)).reasons) return askHub('POST', `/api/farm/printers/${encodeURIComponent(name)}/command`, { command: 'set_ready', args: null, confirm: false });
  return atEngine();
}
export const forget = () => { answer = null; };

/** Answers one and sets the printer ready. What the printer did not take is an error. */
export async function answerCheck(id, body) {
  forget();
  const r = await askHub('POST', `/api/plate-checks/${id}/${body.reason ? 'fail' : 'pass'}`, { ...body, set_ready: true });
  if (r?.ready_error) throw new Error(r.ready_error);
}
