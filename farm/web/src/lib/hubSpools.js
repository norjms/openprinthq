// What the hub knows about spools that the farm's library has no place for: which rolls are still sealed.
// SPDX-License-Identifier: AGPL-3.0-or-later
const AT = '/api/mobile/v1/spools';
async function ask(path, o = {}) {
  const r = await fetch(AT + path, { credentials: 'include', headers: { accept: 'application/json', 'content-type': 'application/json' }, ...o });
  if (!r.ok) throw new Error('The hub did not save it. Try again.');
  return r.json();
}
/** The numbers of the spools nobody has opened, weighed, loaded or printed with. */
export const hubSpools = async () => ((await ask('')).spools || []).filter((s) => s.sealed).map((s) => s.id);
export const hubSpoolOpen = (id) => ask('/' + id + '/open', { method: 'POST', body: '{"opened":true}' });
/** The rule that archives used-up spools: { on, g }. With a change ({ on } or { g }) it is saved first. Null without it. */
export async function hubArchiveRule(change) {
  const body = change && { ...('on' in change ? { spool_archive: change.on } : {}), ...('g' in change ? { spool_archive_g: change.g } : {}) };
  const r = await fetch('/api/farm/settings', { credentials: 'include', headers: { accept: 'application/json', 'content-type': 'application/json' }, ...(body ? { method: 'PUT', body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(r.status === 403 ? 'Only people who may change the settings can change this.' : 'The hub did not save it. Try again.');
  const s = await r.json();
  return 'spool_archive' in s ? { on: s.spool_archive, g: s.spool_archive_g } : null;
}
