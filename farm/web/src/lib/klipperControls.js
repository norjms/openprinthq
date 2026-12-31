// OpenPrintHQ Farm, helpers for a Klipper printer's discovered controls.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engine reads each Klipper printer's own object list and config and
// reports what it found as status.klipper_controls (engine
// services/klipper/controls.py): the light in use and every candidate, the
// chamber sensor, the extruders, the levelling command, bed mesh and so on.
// Nothing here names one machine's objects.

// Dropdown options for the light / chamber sensor pick in printer settings.
// '' = let the engine pick (it only does when the config has exactly one),
// 'none' = this printer has none.
export function klipperPickOptions(candidates, kind) {
  const list = (candidates || []).map((c) =>
    typeof c === 'string' ? { value: c, label: c } : { value: c.key, label: c.label || c.key }
  );
  return [
    { value: '', label: 'Use what its config defines' },
    ...list,
    { value: 'none', label: kind === 'light' ? 'This printer has no light' : 'Do not show a chamber temperature' }
  ];
}

// Quick commands for the Klipper console: only the ones this printer's config
// supports (a U1 has no QUAD_GANTRY_LEVEL). With no discovery yet (older
// engine), the generic list.
export function klipperConsoleMacros(kc) {
  if (!kc) return ['G28', 'QUAD_GANTRY_LEVEL', 'BED_MESH_CALIBRATE', 'M84', 'GET_POSITION', 'M114', 'TURN_OFF_HEATERS', 'FIRMWARE_RESTART'];
  return [
    'G28',
    ...(kc.level?.command ? [kc.level.command] : []),
    ...(kc.bed_mesh ? ['BED_MESH_CALIBRATE'] : []),
    'M84', 'GET_POSITION', 'M114', 'TURN_OFF_HEATERS', 'FIRMWARE_RESTART'
  ];
}

// The axes Klipper has not homed, such as 'Z'; '' when all are, or while it has not said (homedAxes null).
export function homeStillNeeded(homedAxes) {
  if (homedAxes == null) return '';
  return ['X', 'Y', 'Z'].filter((a) => !String(homedAxes).toUpperCase().includes(a)).join('');
}

// Temperature rows for every tool of a multi-extruder printer. extruder is
// reported as nozzle / nozzle_target, extruder1 as tool1 / tool1_target, ...
export function klipperToolRows(kc, T, num) {
  const names = kc?.extruders || [];
  if (names.length < 2) return null;
  return names.map((_, i) => ({
    key: 'tool' + i, kind: 'nozzle', nozzle: i, badge: 'T' + i, label: 'Tool ' + i,
    cur: num(i === 0 ? T.nozzle : T['tool' + i]),
    target: num(i === 0 ? T.nozzle_target : T['tool' + i + '_target']) || 0,
    max: 320
  }));
}
