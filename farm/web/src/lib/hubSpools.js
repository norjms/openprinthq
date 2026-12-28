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
