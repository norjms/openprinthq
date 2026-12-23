// OpenPrintHQ Farm control-plane - a recent sign-in, before handing out access
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing in is the proxy's and the sign-in service's (the hub's docs/sign-in.md). The proxy also says when the
// person typed their password, and a key that outlives the sign-in is only made shortly after that: a browser left
// open, or a cookie someone took, is not enough to make one. The page is told so with Sign-In-Again and asks.
//
// A farm behind a proxy that does not say (X-ophq-signin-since is empty or missing) works as before. So does the
// installer, which asks the control-plane directly with the gateway's secret and has no sign-in to be recent.

export const SINCE = 'x-ophq-signin-since';
export const FRESH_SECONDS = 600;

const STEPS = [
  ['POST', '/api/api-keys', 'make a key'],
  ['POST', '/api/access-keys', 'make a key'],
  ['POST', '/api/integration-token/regenerate', 'make a new key'],
  ['POST', '/api/slicer/addon-key', 'make a key'],
  ['POST', '/api/slicer/printhost-key', 'make a key']
];
// The engine's own keys and accounts, in its own paths (engineReads in team.js).
const ENGINE = [
  [/^\/api\/v1\/api-keys(\/|$)/, 'make a key'],
  [/^\/api\/v1\/(users|groups|mfa)(\/|$)/, 'change an account']
];

/** What this request hands out, in words after "Sign in again to", or null. A path that cannot be read is refused elsewhere. */
export function handsOut(method, route, enginePath) {
  if (route === '/api/engine/*') {
    if (!['POST', 'PUT', 'PATCH'].includes(method) || !enginePath) return null;
    return ENGINE.find(([re]) => re.test(enginePath))?.[1] ?? null;
  }
  return STEPS.find(([m, r]) => m === method && r === route)?.[2] ?? null;
}

/** Was the password typed lately enough? True when the proxy does not say when. */
export function typedLately(headers, now = Date.now()) {
  const v = headers[SINCE];
  if (v === undefined || v === '') return true;
  const since = Number(v);
  return Number.isFinite(since) && since > 0 && now / 1000 - since <= FRESH_SECONDS;
}
