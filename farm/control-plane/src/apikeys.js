// Scoped API keys for scripts and integrations (the OpenPrintHQ hub, n8n, the phone app).
//
// A browser keeps using the Authentik session. A program sends `Authorization: Bearer ophqk_...` (or
// `X-API-Key`) and gets what the key's scope allows, on the same routes:
//   read     look at printers, the queue, files, spools, history
//   submit   read, plus upload files, add or reprint jobs, start a project version, and mark a printer's bed
//            clear (Set ready)
//   control  submit, plus everything else a person can change (printer commands, queue edits, settings)
//   feed     only what a status display needs: printers, their status, the loaded spools, the farm's totals, the
//            current print's picture and camera stills. Not part of the ladder above; for a program that passes
//            the farm's status on, such as the public demo's.
// Account and credential routes (sign-in, users, groups, MFA, keys, cloud logins, backups) never take a
// key: a leaked key must not be able to mint more keys or lock its owner out.
//
// Below control, a key never sees a stored credential either: a printer's access code would let its holder talk to
// the printer directly, past the key's scope (withoutSecrets).
//
// Keys live in printhost_tokens with kind 'api' and a scope. The secret is shown once, at creation.
// SPDX-License-Identifier: AGPL-3.0-or-later

import { withoutLogin } from './camera-address.js';

export const API_KEY_PREFIX = 'ophqk_';
export const SCOPES = ['read', 'submit', 'control', 'feed'];
const RANK = { read: 1, submit: 2, control: 3 };

// Engine paths (after /api/engine, with the /api/v1 prefix) a key may never use.
const NEVER = [
  /^\/api\/v1\/auth(\/|$)/,
  /^\/api\/v1\/mfa(\/|$)/,
  /^\/api\/v1\/users(\/|$)/,
  /^\/api\/v1\/groups(\/|$)/,
  /^\/api\/v1\/api-keys(\/|$)/,
  /^\/api\/v1\/cloud\/(login|verify|token|logout)(\/|$)/,
  /^\/api\/v1\/orca-cloud\/(device|logout)(\/|$)/,
  /^\/api\/v1\/settings\/(backup|restore|reset)(\/|$)/,
  /^\/api\/v1\/github-backup(\/|$)/,
  /^\/api\/v1\/local-backup(\/|$)/,
  /^\/api\/v1\/support(\/|$)/
];

// Writes a 'submit' key may make: getting work into the farm, nothing else.
const SUBMIT = [
  /^\/api\/v1\/queue\/?$/,                                  // add to queue
  /^\/api\/v1\/library\/files\/?$/,                         // upload a file
  /^\/api\/v1\/library\/files\/add-to-queue\/?$/,
  /^\/api\/v1\/library\/files\/[^/]+\/(print|slice)\/?$/,
  /^\/api\/v1\/library\/files\/extract-zip\/?$/,
  /^\/api\/v1\/archives\/upload(-bulk|-source)?\/?$/,
  /^\/api\/v1\/archives\/[^/]+\/(reprint|slice)\/?$/,
  /^\/api\/v1\/makerworld\/(resolve|import)\/?$/,
  // Set ready: the person at the printer says the bed is clear, so the farm may start that printer's next queued
  // job. It sends the printer nothing; it is the last step of getting queued work printed, and a shared desktop's
  // submit key needs it (Orca's OpenPrintHQ tab).
  /^\/api\/v1\/printers\/\d+\/clear-plate\/?$/,
  // A new version of a project: a folder for one send's files under the project (OrcaSlicer's OpenPrintHQ tab
  // files what it sends into a project). It makes a folder and nothing else; the files go in through the upload
  // above, and queueing stays a person's choice on the Queue page.
  /^\/api\/v1\/projects\/\d+\/versions\/?$/
];

// Everything a 'feed' key may ask for, as the control plane is asked (GET only).
const FEED = [
  /^\/api\/engine\/api\/v1\/printers\/?$/,
  /^\/api\/engine\/api\/v1\/printers\/\d+\/(status|cover)$/,
  /^\/api\/engine\/api\/v1\/inventory\/assignments$/,
  /^\/api\/engine\/api\/v1\/spoolman\/inventory\/(slot-assignments\/all|spools)$/,
  /^\/api\/engine\/api\/v1\/archives\/stats$/,
  /^\/api\/cameras$/,
  /^\/api\/cameras\/frame\.jpeg$/
];
export const feedMay = (method, url) => method === 'GET' && FEED.some((r) => r.test(pathOnly(url)));

const SECRET = /^(access_code|password|secret|token|api_key|.+_(password|secret|token|api_key|access_code|auth_key|private_key))$/i;
const LOGIN_IN_URL = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]*@/i;
// The same inside a longer text, such as an error that names the camera address it could not open.
const LOGIN_IN_TEXT = /:\/\/[^/?#\s"'<>\\]*@/g;
const LOGIN_IN_QUERY = /([?&](?:user(?:name)?|usr|login|pass(?:word|wd)?|pwd|psw|token|auth|key|api_?key|secret)=)[^&#\s]*/gi;
const CAMERA_URL = /(^|_)camera_(\w+_)?url$/i;
/** An answer for someone who may not see stored credentials (credentials.js): they are blank, and addresses lose
 *  their sign-in. */
export function withoutSecrets(v, key = '') {
  if (Array.isArray(v)) return v.map((x) => withoutSecrets(x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutSecrets(x, k)]));
  if (typeof v !== 'string' || !v) return v;
  if (SECRET.test(key)) return '';
  // A camera's address may hold a plain password, with characters an address has no place for: it is read as one, and
  // blank when it can't be told where the password ends.
  if (CAMERA_URL.test(key) && v.includes('@') && /^[a-z]+:\/\//i.test(v)) v = withoutLogin(v) || '';
  return v.replace(LOGIN_IN_URL, '$1').replace(LOGIN_IN_TEXT, '://').replace(LOGIN_IN_QUERY, '$1');
}

function pathOnly(p) {
  const s = String(p || '/');
  const q = s.indexOf('?');
  return q >= 0 ? s.slice(0, q) : s;
}

/**
 * A path that can mean something else further on. The rules here read the path as it was sent, but the engine decodes
 * it, and fetch turns a backslash into a slash and drops what follows a #. So a key's path holds only plain characters
 * and escapes that were needed: no escaped letter, digit, dot, dash, underscore, tilde, slash, backslash or percent
 * sign, no empty part and no "." or "..".
 */
const PLAIN = /^(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[0-9A-Fa-f]{2})+$/;
const NEEDLESS = /%(?:2[DEFdef5]|3\d|4[1-9A-Fa-f]|5[0-9ACFacf]|6[1-9A-Fa-f]|7[0-9AEae]|00)/;
const odd = (p) => !PLAIN.test(p) || NEEDLESS.test(p) || /\/\/|(^|\/)\.{1,2}(\/|$)/.test(p);

/** The scope a request to the engine needs, or 'deny' when no key may make it. */
export function scopeFor(method, enginePath) {
  const p = pathOnly(enginePath);
  if (odd(p)) return 'deny';
  if (NEVER.some((r) => r.test(p))) return 'deny';
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return 'read';
  if (m === 'POST' && SUBMIT.some((r) => r.test(p))) return 'submit';
  return 'control';
}

/** Does a key with scope `have` cover a request that needs `need`? */
export function allows(have, need) {
  if (need === 'deny' || have === 'feed') return false;      // a feed key goes by feedMay alone
  return (RANK[have] || 0) >= (RANK[need] || 99);
}

export function normalizeScope(s) {
  const v = String(s || '').toLowerCase().trim();
  return SCOPES.includes(v) ? v : null;
}

/** The key a request carries, if any (never a session cookie). */
export function presentedKey(req) {
  const h = req.headers || {};
  const auth = String(h['authorization'] || '');
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  const k = (bearer ? bearer[1] : (h['x-api-key'] || '')).trim();
  return k.startsWith(API_KEY_PREFIX) ? k : '';
}

/**
 * Resolve the caller as a key holder. Answers { user, key } or sends the error and answers null.
 * `resolveToken(secret)` -> { userId, email, kind, scope, tokenId } | null; `getUser(id)` -> user row.
 */
export async function keyCaller(req, reply, need, { resolveToken, getUser }) {
  const secret = presentedKey(req);
  if (!secret) { reply.code(401).send({ error: 'not authenticated' }); return null; }
  const who = await resolveToken(secret);
  if (!who || who.kind !== 'api') { reply.code(401).send({ error: 'invalid or expired API key' }); return null; }
  if (need === 'deny' || !(who.scope === 'feed' ? feedMay(req.method, req.url) : allows(who.scope, need))) {
    reply.code(403).send({
      error: need === 'deny' ? 'API keys cannot use this route; sign in instead' : `this key's scope is ${who.scope}; this needs ${need}`,
      needs: need === 'deny' ? null : need
    });
    return null;
  }
  const user = await getUser(who.userId);
  if (!user) { reply.code(401).send({ error: 'invalid or expired API key' }); return null; }
  return { user, key: { id: who.tokenId, scope: who.scope } };
}
