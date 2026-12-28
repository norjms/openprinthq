// An ejection profile as the page edits it: its G-code as a list of steps, one line each.
// SPDX-License-Identifier: AGPL-3.0-or-later
export const toSteps = (gcode) => String(gcode || '').split('\n').map((s) => s.trim()).filter(Boolean);
export const toGcode = (steps) => steps.map((s) => String(s).trim()).filter(Boolean).join('\n');

/** The list with step `i` one place up (-1) or down (+1). The same list when it is already at the end. */
export function move(steps, i, by) {
  const j = i + by;
  if (j < 0 || j >= steps.length) return steps;
  const out = [...steps];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export const EMPTY = { name: '', gcode: '', max_bed_temp_c: 35, timeout_s: 3600, settle_s: 30, max_consecutive: 5, allowed_plates: null, verify_with_camera: false, before_url: null, after_url: null };

/** What the form holds as the engine takes it, or { error }. */
export function toProfile(f) {
  const name = String(f.name || '').trim(), gcode = toGcode(f.steps || []);
  if (!name) return { error: 'Give the profile a name.' };
  if (!gcode) return { error: 'Add at least one step.' };
  const n = (v, min, max, what) => { const x = Number(v); if (v === '' || v == null || !Number.isFinite(x) || x < min || x > max) throw new Error(`${what} has to be between ${min} and ${max}.`); return x; };
  try {
    const plates = String(f.plates || '').split(',').map((s) => s.trim()).filter(Boolean);
    return { profile: { name, gcode,
      max_bed_temp_c: n(f.max_bed_temp_c, 0, 120, 'The bed temperature'), timeout_s: Math.round(n(f.wait_min, 0.5, 240, 'The longest wait') * 60),
      settle_s: Math.round(n(f.settle_s, 0, 3600, 'The time for the eject')), max_consecutive: Math.round(n(f.max_consecutive, 0, 1000, 'The number of parts in a row')),
      allowed_plates: plates.length ? plates : null, verify_with_camera: !!f.verify_with_camera,
      before_url: String(f.before_url || '').trim() || null, after_url: String(f.after_url || '').trim() || null } };
  } catch (e) { return { error: e.message }; }
}
