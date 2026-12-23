// What each printer is doing right now: what the one-way feed says and nothing else. Without a feed no printer is
// connected, and the page says so (boot.js).
// Pure functions: the service worker, the preview server and the capture tool all use them.
// SPDX-License-Identifier: AGPL-3.0-or-later

const BUSY = /RUNNING|PRINT|PAUSE|PREPARE|HEAT|SLICING/i;

/** How a printer's camera stands in what home sent: 'on' (there is a picture), 'starting' (switched on, first picture on
 *  its way: home takes pictures only while someone watches) or 'off'. */
export const cameraKind = (state, n) => (!state?.cameras ? 'off' : (state.cams || []).includes(n) ? 'on' : (state.starting || []).includes(n) ? 'starting' : 'off');

export const isBusy = (s) => !!(s?.connected && BUSY.test(s.state || ''));

/** Every printer's status: {n: {status, real}}. `status` is {n: ...} as demo/feed/clean.mjs made it, or nothing.
 *  `real` is true while the printer has a print on it that is under way: only then are its name and picture sent. */
export function printerStates(printers, status) {
  return Object.fromEntries(printers.map((p) => { const s = structuredClone(status?.[p.n] || { connected: false }); return [p.n, { status: s, real: isBusy(s) }]; }));
}

/** When the print under way began, worked out from how far it is and how long it has left. */
export const startedAt = (s, now) => now - 60000 * Math.max(1, Math.round((s.remaining_time || 0) * (s.progress || 0) / Math.max(1, 100 - (s.progress || 0))));

/** The engine's GET /printers/{id}/status for one printer: `base` is what the engine answered for it when the
 *  snapshot was taken (every field, nothing connected). */
export function engineStatus(base, n, state) {
  const { has_picture, ...s } = state.status;
  if (!s.connected) return { ...base, connected: false };
  return { ...base, ...s, name: base.name, current_print: s.subtask_name, gcode_file: null,
    cover_url: has_picture && s.subtask_name ? `/api/v1/printers/${n}/cover` : null,
    sdcard: true, ipcam: true, wired_network: true, developer_mode: null };
}
