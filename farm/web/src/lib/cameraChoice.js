// A printer's cameras as the Cameras panel and the live view both see them.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One list, from the control-plane's GET /api/cameras, decides which cameras a printer has, what each is
// called, which one the live view shows and what its source label says. The panel and the live view used to
// decide this separately (the panel from a copied list of Bambu models, the label from "any Bambu printer is
// RTSP", the picture from the engine), and they drifted: an H3C showed its camera with "No cameras for this
// printer yet" under it. Plain functions, so they can be tested without a browser.

/** This printer's cameras out of the whole list, in the order the server gives (chamber first, then own, then added). */
export function camerasOf(list, printerId) {
  return (Array.isArray(list) ? list : []).filter((c) => String(c?.printer_id) === String(printerId));
}

/**
 * Whether a printer has a camera to show, by the same list: true, false, or null while the list is not known. A
 * printer without one gets no live view and is never asked for pictures; one that is not answering still has it.
 */
export function hasCamera(list, printerId) {
  return Array.isArray(list) ? camerasOf(list, printerId).some((c) => c.enabled) : null;
}

/** The camera the live view shows: the one chosen if it is still there and switched on, else the first switched on. */
export function currentCamera(cams, chosen) {
  const on = (cams || []).filter((c) => c && c.enabled);
  return on.find((c) => c.stream_name === chosen) || on[0] || null;
}

/** The label on the camera bar: what the shown camera actually plays as. */
export function sourceLabel(cam) {
  if (!cam) return '';
  // A Bambu printer's own camera that go2rtc cannot pull (LAN liveview off) still plays: the engine streams it
  // as MJPEG, from the port 6000 preview and then the Bambu cloud camera.
  if (!cam.live) return engineStreamFor(cam) ? 'live · engine' : 'stills';
  const s = String(cam.source || '');
  if (/^rtsps?:/i.test(s)) return 'live · rtsp';
  if (/^https?:/i.test(s)) return 'live · mjpeg';
  if (/^rtmp:/i.test(s)) return 'live · rtmp';
  if (/^onvif:/i.test(s)) return 'live · onvif';
  return 'live';
}

/**
 * Where still pictures of a camera come from. A Bambu printer's own camera: the engine's snapshot, which reaches
 * it however it can (RTSP, the port 6000 preview, the cloud camera), as it always has. So does a camera only the
 * engine reaches (source "engine": a USB one on its machine). Every other camera: the control-plane's frame of
 * that named stream. No camera known yet: the engine, as before.
 */
export function stillsFrom(cam) {
  if (!cam || cam.source === 'engine' || (cam.kind === 'builtin' && cam.vendor === 'bambu')) return 'engine';
  return 'stream';
}

/** The file name of a saved still: the printer, its camera when it has several, and when it was taken. */
export function stillName(printer, camera = '', at = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const when = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return `${[printer, camera, when].filter(Boolean).join(' ').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')}.jpg`;
}

/**
 * Whether the live view plays the engine's own MJPEG stream of this camera when video does not play: a Bambu
 * printer's own camera, which the engine reaches by RTSP, the port 6000 preview or the cloud camera, and any camera
 * the server says the engine holds too (`engine`: a Snapmaker U1's webcam, say). An added camera has its own stream
 * instead.
 */
export function engineStreamFor(cam) {
  return cam?.engine === true || stillsFrom(cam) === 'engine';
}

/**
 * Whether to open with the engine's stream instead of waiting for video to fail first: go2rtc cannot pull the
 * camera, or it is a webcam over HTTP, which is MJPEG as a rule and no browser plays that as WebRTC or MSE video.
 */
export function engineStreamFirst(cam) {
  return Boolean(cam) && engineStreamFor(cam) && (cam.live === false || /^https?:/i.test(String(cam.source || '')));
}

/** The engine's MJPEG stream of a printer's own camera, through the farm's engine gateway. */
export function engineStreamUrl(base, printerId, fps = 10) {
  const rate = Math.max(1, Math.min(30, Math.round(Number(fps) || 10)));
  return `${base}/api/engine/api/v1/printers/${encodeURIComponent(printerId)}/camera/stream?fps=${rate}`;
}

/** How a camera's kind reads in the panel. */
export function kindLabel(kind) {
  return { builtin: "printer's own", engine: 'external', extra: 'added' }[kind] || kind || '';
}

/** What is wrong with a camera's name and stream address, or null. The server reads the address and says the rest. */
export function cameraFormError(name, url, { needUrl = true } = {}) {
  if (!String(name || '').trim()) return 'Give the camera a label, such as Nozzle cam.';
  if (String(name).trim().length > 60) return 'Keep the label to 60 characters.';
  if (needUrl && !/^(rtsps?|rtmp|https?|onvif):\/\/./i.test(String(url || '').trim())) {
    return 'The stream address starts with rtsp://, rtsps://, rtmp://, http:// or https://.';
  }
  return null;
}

/**
 * What the camera form sends: the label, and only what was typed of the rest, so that a camera keeps what was left
 * empty. The user name and password go exactly as typed, spaces included: the server does any encoding. `forget`
 * takes the saved ones away.
 */
export function cameraPatch({ name, url = '', username = '', password = '', forget = false }) {
  const out = { name: String(name).trim() };
  if (url.trim()) out.url = url.trim();
  if (forget) return { ...out, username: '', password: '' };
  if (username) out.username = username;
  if (password) out.password = password;
  return out;
}
