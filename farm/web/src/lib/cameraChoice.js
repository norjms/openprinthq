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

/** The camera the live view shows: the one chosen if it is still there and switched on, else the first switched on. */
export function currentCamera(cams, chosen) {
  const on = (cams || []).filter((c) => c && c.enabled);
  return on.find((c) => c.stream_name === chosen) || on[0] || null;
}

/** The label on the camera bar: what the shown camera actually plays as. */
export function sourceLabel(cam) {
  if (!cam) return '';
  if (!cam.live) return 'stills';
  const s = String(cam.source || '');
  if (/^rtsps?:/i.test(s)) return 'live · rtsp';
  if (/^https?:/i.test(s)) return 'live · mjpeg';
  if (/^rtmp:/i.test(s)) return 'live · rtmp';
  return 'live';
}

/**
 * Where still pictures of a camera come from. A Bambu printer's own camera: the engine's snapshot, which reaches
 * it however it can (RTSP, the port 6000 preview, the cloud camera), as it always has. Every other camera: the
 * control-plane's frame of that named stream. No camera known yet: the engine, as before.
 */
export function stillsFrom(cam) {
  if (!cam || (cam.kind === 'builtin' && cam.vendor === 'bambu')) return 'engine';
  return 'stream';
}

/** How a camera's kind reads in the panel. */
export function kindLabel(kind) {
  return { builtin: "printer's own", engine: 'external', extra: 'added' }[kind] || kind || '';
}

/** What is wrong with a camera's name and stream address, or null. The server checks the same again. */
export function cameraFormError(name, url, { needUrl = true } = {}) {
  if (!String(name || '').trim()) return 'Give the camera a label, such as Nozzle cam.';
  if (String(name).trim().length > 60) return 'Keep the label to 60 characters.';
  if (needUrl && !/^(rtsps?|rtmp|https?):\/\/\S+$/i.test(String(url || '').trim())) {
    return 'The stream address starts with rtsp://, rtsps://, rtmp://, http:// or https://.';
  }
  return null;
}
