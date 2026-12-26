// A paused print: why it stands still and the steps that let it go on (the hub's GET and POST under
// /api/farm/printers/{name}, services/paused.py). Without the hub there is only a plain resume.
// SPDX-License-Identifier: AGPL-3.0-or-later

async function ask(url, body) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', credentials: 'include', redirect: 'manual',
    headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : "The printer didn't take that. Try again, or use its own screen.");
  return d;
}
const at = (name) => `/api/farm/printers/${encodeURIComponent(name)}`;

/** Take one of the steps. clear takes the printer's other alerts off the list too. */
export const goOn = (name, step, clear = false) => ask(`${at(name)}/go-on`, { action: step.action === 'resume' ? null : step.action, error: step.error || null, clear });

/** The steps as a status menu takes them (printerMenu's act.again). after runs once the printer has taken one. */
export const againSteps = (name, info, after) => (info?.steps || []).map((s) => ({ label: s.label, run: async (clear) => { await goOn(name, s, clear); await after(); } }));

/** Follows one printer: what() is { name, live, alerts }. info is null while it is not paused, or the hub doesn't answer. */
export function watchPaused(what) {
  let info = $state(null);
  const key = $derived.by(() => {
    const { name, live, alerts } = what();
    if (!name || !live?.connected || !/pause/i.test(live.state || '')) return '';
    return JSON.stringify([name, (live.hms_errors || []).map((e) => e.full_code), (alerts || []).map((a) => a.id)]);
  });
  $effect(() => {
    if (!key) { info = null; return; }
    let gone = false;
    ask(`${at(JSON.parse(key)[0])}/paused`).then((d) => { if (!gone) info = d?.paused ? d : null; }).catch(() => { if (!gone) info = null; });
    return () => { gone = true; };
  });
  return { get info() { return info; } };
}
