// OpenPrintHQ control-plane - a camera's address and its sign-in
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A camera's address can hold a user name and password (rtsp://user:password@host/stream), and in an address
// characters such as @ # / ? : % and spaces must be written as codes (%40, %23). Nobody should have to know that,
// so all of it happens here: a user name and password given on their own are taken letter for letter and encoded,
// and an address pasted whole is read even when the password in it is plain. What comes out is always one properly
// encoded address, which is what is stored and what go2rtc gets.
//
// A password is never guessed at. When an address with a plain password can be read in more than one way, it is
// refused with a message that asks for the separate boxes: a wrong guess would take part of the password for the
// host or the path, and those are shown.

const SCHEME = /^(rtsps?|rtmp|https?|onvif):\/\//i;
const HOST = /^(\[[0-9a-f:.]+\]|[\p{L}\p{N}._-]+)(:\d{1,5})?(?=[/?#]|$)/iu;
// What may stand unencoded in the sign-in part of an address (Go's net/url, which go2rtc reads it with).
const LOGIN_CHARS = /^[A-Za-z0-9\-._:~!$&'()*+,;=%@]*$/;
const BAD_ESCAPE = /%(?![0-9a-f]{2})/i;
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_ADDRESS = 1000;
const MAX_LOGIN = 256;

export const NOT_AN_ADDRESS = 'The stream address must be a full rtsp, rtsps, rtmp, http, https or onvif address, such as rtsp://camera.local:554/stream1.';
export const TWO_WAYS = 'This address can be read in more than one way because of the characters in its password. Take the user name and password out of the address and type them in their own boxes.';
export const BAD_LOGIN = `The user name and password can have up to ${MAX_LOGIN} characters each, and no line breaks or other control characters.`;

/** A host that can hardly be part of a password: an IP address, or this printer's own machine. */
const plainlyHost = (h) => /^(\[|\d{1,3}(\.\d{1,3}){3}(:|$)|printer(:|$)|localhost(:|$))/i.test(h);

/** One half of a sign-in as it goes into an address, from plain text. */
const encode = (s) => encodeURIComponent(s);

/** The same from half a sign-in found in an address: encoded once, whether or not it already was. */
function proper(part, encoded) {
  if (!encoded) return encode(part);
  try { return encode(decodeURIComponent(part)); }
  catch { return part.replace(/[:@]/g, encode); }   // escapes of another character set than UTF-8 stay as they are
}

/** Where the sign-in ends in what follows the scheme: the index of its @, -1 for no sign-in, null when unclear. */
function loginEnd(rest, loginApart) {
  const ats = [];
  for (let i = rest.indexOf('@'); i >= 0; i = rest.indexOf('@', i + 1)) {
    const m = HOST.exec(rest.slice(i + 1));
    if (m) ats.push({ at: i, host: m[0] });
  }
  const cut = rest.search(/[/?#]/);
  const authority = cut < 0 ? rest.length : cut;
  const usual = ats.filter((a) => a.at < authority).at(-1) || null;    // as every program reads an address
  const later = ats.filter((a) => a.at > authority);                   // only right when the password holds / ? or #
  if (!later.length) return usual ? usual.at : -1;

  const first = usual ? usual.host : HOST.exec(rest)?.[0] || null;
  const ip = later.filter((a) => plainlyHost(a.host));
  const pick = later.length === 1 ? later[0] : ip.length === 1 ? ip[0] : null;
  if (!first) return pick && rest.slice(0, pick.at).includes(':') ? pick.at : null;
  // The @ further on belongs to the path: the host is certain, the path holds an address of its own, or the
  // sign-in was given apart from the address.
  const belongs = (plainlyHost(first) && !ip.length) || (loginApart && !usual) || rest.slice(authority, later[0].at).includes('://');
  if (belongs) return usual ? usual.at : -1;
  return !plainlyHost(first) && pick && plainlyHost(pick.host) && rest.slice(0, pick.at).includes(':') ? pick.at : null;
}

/**
 * An address as typed or pasted: { scheme, username, password, rest } with the sign-in properly encoded (null
 * for what is not there), or { error }. `loginApart`: the user name or password was given on its own.
 */
export function readAddress(text, { loginApart = false } = {}) {
  const u = String(text ?? '').trim();
  const m = SCHEME.exec(u);
  if (!m || u.length > MAX_ADDRESS || CONTROL.test(u) || !u.isWellFormed()) return { error: NOT_AN_ADDRESS };
  const all = u.slice(m[0].length);
  const end = loginEnd(all, loginApart);
  if (end === null) return { error: TWO_WAYS };
  const rest = all.slice(end + 1);
  if (!HOST.test(rest) || /\s/.test(rest)) return { error: NOT_AN_ADDRESS };
  try { new URL(m[0] + rest); } catch { return { error: NOT_AN_ADDRESS }; }
  if (end < 0) return { scheme: m[0], username: null, password: null, rest };
  const login = all.slice(0, end);
  const encoded = LOGIN_CHARS.test(login) && !BAD_ESCAPE.test(login);
  const colon = login.indexOf(':');
  return {
    scheme: m[0],
    username: proper(colon < 0 ? login : login.slice(0, colon), encoded),
    password: colon < 0 ? null : proper(login.slice(colon + 1), encoded),
    rest
  };
}

const plainOk = (s) => typeof s === 'string' && s.length <= MAX_LOGIN && !CONTROL.test(s) && s.isWellFormed();
const encodedOk = (s) => !/%(?:[01][0-9a-f]|7f)/i.test(s);   // a line break would end the header the camera is sent

/**
 * The address to store: { source } or { error }. `url` is the address as typed; `username` and `password` are taken
 * letter for letter and go before a sign-in inside the address. Changing a camera, `saved` is the address it has:
 * whatever is not given stays as it was, the sign-in too when only the address changes. An empty user name and an
 * empty password together take the sign-in away.
 */
export function cameraSource({ url, username, password }, saved = null) {
  const given = (v) => v !== undefined && v !== null;
  if ((given(username) && !plainOk(username)) || (given(password) && !plainOk(password))) return { error: BAD_LOGIN };
  const was = saved ? readAddress(saved) : null;
  const now = given(url) ? readAddress(url, { loginApart: Boolean(username || password) }) : was;
  if (!now) return { error: NOT_AN_ADDRESS };
  if (now.error) return now;
  const user = (given(username) ? encode(username) : now.username ?? was?.username) || '';
  const pass = (given(password) ? encode(password) : now.password ?? was?.password) || '';
  if (!encodedOk(user) || !encodedOk(pass)) return { error: BAD_LOGIN };
  const login = user || pass ? `${user}${pass ? `:${pass}` : ''}@` : '';
  return { source: now.scheme + login + now.rest };
}

/** A stored or found address in its proper form, or null when it is not one go2rtc can pull. */
export function properAddress(url) { return cameraSource({ url: String(url ?? '') }).source || null; }

/** Whether an address holds a sign-in. */
export function hasLogin(url) {
  const a = readAddress(url);
  return Boolean(a.username || a.password);
}

/** Whether it has a password, which a user name alone is not. */
export function hasPassword(url) { return Boolean(readAddress(url).password); }

/** An address without its sign-in, for showing, or null when it cannot be read. */
export function withoutLogin(url) {
  const a = readAddress(url);
  return a.error ? null : a.scheme + a.rest;
}
