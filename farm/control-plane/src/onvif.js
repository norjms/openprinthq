// OpenPrintHQ control-plane - the streams of an ONVIF camera
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// go2rtc speaks ONVIF: asked with a camera's address and sign-in, it lists the camera's media profiles, each as a source
// of its own (onvif://HOST?subtype=PROFILE). Picking one makes an ordinary added camera of it (cameras.js), so this only
// asks and puts the answer in plain words.

import { cameraSource, withoutLogin } from './camera-address.js';
import { GO2RTC_URL } from './cameras.js';

const TIMEOUT_MS = 15000;

/** The camera's ONVIF address from what was typed: a host with or without a port, or an address pasted whole. */
export function onvifSource({ address, username, password }) {
  const typed = String(address ?? '').trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const { source, error } = cameraSource({ url: `onvif://${typed}`, username, password });
  return error ? { error: error.startsWith('The stream address') ? 'Type the camera\'s address, such as 192.168.1.60 or 192.168.1.60:8000.' : error } : { source };
}

/** Why go2rtc could not ask the camera, as a person can act on it. go2rtc's own words can hold the sign-in. */
export function plainReason(text) {
  if (/\b40[013]\b|not ?authorized|unauthorized|sender not|forbidden/i.test(text)) return 'The camera refused the user name or password. Some cameras have a separate user for ONVIF.';
  if (/refused|no such host|no route|unreachable|timeout|deadline|reset/i.test(text)) return 'Nothing answers as an ONVIF camera there. Check the address and the port, and that ONVIF is switched on in the camera\'s settings.';
  return 'The camera answered, but not as an ONVIF camera does. Check the port, and the user name and password. If it stays like this, add it by its stream address.';
}

/** go2rtc's answer as the choices to show, the camera's own order kept: its main stream comes first as a rule. */
export function choices(sources) {
  const out = [];
  for (const s of Array.isArray(sources) ? sources : []) {
    const url = withoutLogin(s?.url), profile = /[?&]subtype=([^&]+)/.exec(s?.url || '');
    if (!url || !profile || /[?&]snapshot\b/.test(url)) continue;     // a snapshot is not video
    let name = profile[1];
    try { name = decodeURIComponent(name); } catch { /* shown as it is */ }
    out.push({ name: `Stream ${out.length + 1} (${name})`, url });
  }
  return out;
}

/** { streams: [{ name, url }] }, the addresses without the sign-in, or { error }. */
export async function onvifStreams(body) {
  const { source, error } = onvifSource(body);
  if (error) return { error };
  let r, text;
  try {
    r = await fetch(`${GO2RTC_URL}/api/onvif?src=${encodeURIComponent(source)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await r.text();
  } catch (e) {
    return { error: e?.name === 'TimeoutError' ? plainReason('timeout') : 'The farm\'s camera service is not answering. Try again in a minute.' };
  }
  if (!r.ok) return { error: plainReason(text) };
  let streams = [];
  try { streams = choices(JSON.parse(text)?.sources); } catch { /* not an answer */ }
  return streams.length ? { streams } : { error: 'The camera answered, but offers no video stream.' };
}
