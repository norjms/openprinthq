// The websocket behind a camera's live view. The browser runs go2rtc's own player (web/src/lib/vendor/go2rtc), which
// speaks go2rtc's websocket protocol: small JSON messages {type, value} both ways, and video down. The farm stands in
// between: it has checked the sign-in and the printer before the upgrade, picked the camera itself, and lets through
// only what a player says. go2rtc's API is never reachable from a browser.
// SPDX-License-Identifier: AGPL-3.0-or-later

const ALLOWED = new Set(['mse', 'mjpeg', 'webrtc/offer', 'webrtc/candidate']);
const MAX = 64 * 1024;               // a WebRTC offer is a few KB
const GATHER_MS = 6000;

/** A message from the browser as {type, value}, or null for anything a player doesn't say. */
export function playerMessage(data, isBinary = false) {
  if (isBinary || data.length > MAX) return null;
  let m;
  try { m = JSON.parse(data.toString()); } catch { return null; }
  if (!m || !ALLOWED.has(m.type) || (m.value !== undefined && typeof m.value !== 'string')) return null;
  return { type: m.type, value: m.value ?? '' };
}

/** An SDP offer with the network candidates that came after it, for whoever takes them only as one piece. */
export function withCandidates(sdp, candidates) {
  const lines = candidates.filter((c) => /^candidate:[^\r\n]+$/.test(c)).map((c) => `a=${c}\r\n`).join('');
  // Everything runs over the first media section (max-bundle), so the candidates belong at its end.
  const first = sdp.indexOf('\r\nm=');
  const second = first < 0 ? -1 : sdp.indexOf('\r\nm=', first + 4);
  const at = second < 0 ? sdp.length : second + 2;
  return sdp.slice(0, at) + lines + sdp.slice(at);
}

/**
 * A camera behind a connector: its go2rtc is on another network, and the way there carries one question and one
 * answer. So the offer waits for its candidates (or six seconds: a TURN relay takes a round trip) and goes as one.
 * Only WebRTC works there. `answer(offerSdp)` resolves to the answer's SDP.
 */
export function connectorSession(socket, answer, { gatherMs = GATHER_MS } = {}) {
  const say = (type, value) => { if (socket.readyState === 1) socket.send(JSON.stringify({ type, value })); };
  const candidates = [];
  let offer = null; let complete = false; let asked = false; let timer = null;
  const ask = async () => {
    if (asked || !offer) return;
    asked = true;
    clearTimeout(timer);
    try { say('webrtc/answer', await answer(withCandidates(offer, candidates))); }
    catch (e) { say('error', `webrtc/offer: ${e.message}`); }
  };
  socket.on('message', (data, isBinary) => {
    const m = playerMessage(data, isBinary);
    if (!m) return;
    if (m.type === 'webrtc/offer') {
      if (offer) return;
      offer = m.value;
      timer = setTimeout(ask, gatherMs);
      if (complete) ask();
    } else if (m.type === 'webrtc/candidate') {
      if (m.value) { if (candidates.length < 100) candidates.push(m.value); } else { complete = true; ask(); }
    } else say('error', `${m.type}: this camera plays over WebRTC only`);
  });
  socket.on('close', () => clearTimeout(timer));
}
