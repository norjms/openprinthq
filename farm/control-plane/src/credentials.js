// OpenPrintHQ Farm control-plane - who sees stored credentials
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A printer's access code lets whoever holds it talk to the printer directly, past everything the farm checks. So
// only those who set printers up see one: an owner, and an owner's key with the scope control. Everyone else, a
// person signed in as a member of the team or a key with less, gets the same answers with the credentials blank
// (withoutSecrets in apikeys.js), and does not get the engine's files that hold them (backups, support files).
//
// This module is pure; server.js decides who is asking (credentialsHidden) and does the I/O.
import { withoutSecrets } from './apikeys.js';

const FILES = /^\/api\/v1\/(settings\/backup|github-backup|local-backup|support)(\/|$)/i;

/**
 * Does this engine path answer with, or send away, a file that holds stored credentials? The path is read the way
 * the engine will read it: dot parts resolved, backslashes turned and escapes decoded. One that cannot be read
 * counts as a yes.
 */
export function holdsCredentials(enginePath) {
  try {
    const p = decodeURIComponent(new URL('http://engine' + String(enginePath || '/')).pathname);
    return FILES.test(p) || FILES.test(new URL('http://engine' + p.replace(/\/{2,}/g, '/')).pathname);
  } catch { return true; }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A change from someone who saw `current` with its credentials blank: a field that comes back exactly as it was
 * shown is a form returning what it was given, so it keeps the stored value instead of saving the blank over it.
 */
export function keepHidden(body, current) {
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v);
  if (!plain(body) || !plain(current)) return body;
  const shown = withoutSecrets(current);
  return Object.fromEntries(Object.entries(body).map(([k, v]) =>
    [k, Object.hasOwn(current, k) && !same(shown[k], current[k]) && same(v, shown[k]) ? current[k] : v]));
}
