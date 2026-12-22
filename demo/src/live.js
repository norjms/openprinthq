// What each printer is doing right now, from the one-way feed (or the recording when there is none) and the clock.
// Pure functions: the service worker, the preview server and the capture tool all use them.
// SPDX-License-Identifier: AGPL-3.0-or-later

const BUSY = /RUNNING|PRINT|PAUSE|PREPARE|HEAT|SLICING/i;
const HEAT = { PLA: [220, 60], PETG: [250, 70], ABS: [260, 100], ASA: [260, 100], TPU: [230, 45] };
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const wobble = (now, seed, amp) => amp * Math.sin(now / 9000 + seed * 1.7);

/** How a printer's camera stands in what home sent: 'on' (there is a picture), 'starting' (switched on, first picture on
 *  its way: home takes pictures only while someone watches) or 'off'. */
export const cameraKind = (state, n) => (!state?.cameras ? 'off' : (state.cams || []).includes(n) ? 'on' : (state.starting || []).includes(n) ? 'starting' : 'off');

export const isBusy = (s) => !!(s?.connected && BUSY.test(s.state || ''));

/** Where an example print is at `now` (ms): minutes in, progress, layer; or finished and waiting for its plate. */
export function examplePhase(ex, job, now, gap) {
  const span = job.minutes + gap;
  const at = ((now / 60000 + ex.offset) % span + span) % span;
  const running = at < job.minutes;
  return { running, startedAt: now - at * 60000, minutesIn: Math.min(at, job.minutes), progress: running ? Math.min(99, Math.floor((at / job.minutes) * 100)) : 100,
    remaining: running ? Math.max(1, Math.ceil(job.minutes - at)) : 0, layer: running ? Math.max(1, Math.ceil((at / job.minutes) * job.layers)) : job.layers };
}

/**
 * Every printer's live status.
 * feed: {printers, status: {n: ...}} as demo/feed/clean.mjs made it; examples: seed/examples.json with each
 * print's job {name, minutes, layers, material, file} filled in by the build.
 * Answers {n: {status, example: job|null, real: bool}}.
 */
export function printerStates(feed, examples, now) {
  const out = {};
  for (const p of feed.printers) {
    const n = p.n, s = structuredClone(feed.status[n] || {});
    const ex = examples.prints.find((e) => e.n === n);
    if (!s.connected || isBusy(s) || !ex) { out[n] = { status: s, example: null, real: isBusy(s) }; continue; }
    const ph = examplePhase(ex, ex.job, now, examples.gap_minutes);
    const [hot, bed] = HEAT[ex.job.material] || HEAT.PLA;
    const t = { ...(s.temperatures || {}) };
    if (ph.running) {
      const warm = ph.minutesIn < 3 ? ph.minutesIn / 3 : 1;
      t.nozzle = round(28 + (hot - 28) * warm + wobble(now, n, 0.8), 1); t.nozzle_target = hot; t.nozzle_heating = warm < 1;
      t.bed = round(26 + (bed - 26) * warm + wobble(now, n + 3, 0.3), 1); t.bed_target = bed; t.bed_heating = warm < 1;
      if ('chamber' in t) t.chamber = round(33 + wobble(now, n + 5, 0.4), 0);
    }
    Object.assign(s, { state: ph.running ? 'RUNNING' : 'FINISH', subtask_name: ex.job.name, progress: ph.progress, remaining_time: ph.remaining, layer_num: ph.layer, total_layers: ex.job.layers,
      stg_cur: ph.running ? 0 : -1, stg_cur_name: null, awaiting_plate_clear: !ph.running, temperatures: t, has_picture: true, chamber_light: true,
      cooling_fan_speed: ph.running ? 100 : 0, big_fan1_speed: ph.running ? 40 : 0, big_fan2_speed: ph.running ? 30 : 0, heatbreak_fan_speed: ph.running ? 100 : 0 });
    out[n] = { status: s, example: { ...ex.job, n, startedAt: ph.startedAt, running: ph.running, progress: ph.progress }, real: false };
  }
  return out;
}

/** The engine's GET /printers/{id}/status for one printer: `base` is what the engine answered for it when the
 *  snapshot was taken (every field, nothing connected). */
export function engineStatus(base, n, state) {
  const { has_picture, ...s } = state.status;
  return { ...base, ...s, name: base.name, current_print: s.subtask_name, gcode_file: null,
    cover_url: has_picture && s.subtask_name ? `/api/v1/printers/${n}/cover` : null,
    sdcard: true, ipcam: true, wired_network: true, developer_mode: null };
}
