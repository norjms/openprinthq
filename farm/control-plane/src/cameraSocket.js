// The websocket behind a camera's live view. The browser runs go2rtc's own player (web/src/lib/vendor/go2rtc), which
// speaks go2rtc's websocket protocol: small JSON messages {type, value} both ways, and video down. The farm stands in
// between: it has checked the sign-in and the printer before the upgrade, picked the camera itself, and lets through
// only what a player says. go2rtc's API is never reachable from a browser.
// SPDX-License-Identifier: AGPL-3.0-or-later

const ALLOWED = new Set(['mse', 'mjpeg', 'webrtc/offer', 'webrtc/candidate']);
const MAX = 64 * 1024;               // a WebRTC offer is a few KB

/** A message from the browser as {type, value}, or null for anything a player doesn't say. */
export function playerMessage(data, isBinary = false) {
  if (isBinary || data.length > MAX) return null;
  let m;
  try { m = JSON.parse(data.toString()); } catch { return null; }
  if (!m || !ALLOWED.has(m.type) || (m.value !== undefined && typeof m.value !== 'string')) return null;
  return { type: m.type, value: m.value ?? '' };
}
