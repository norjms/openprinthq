// OpenPrintHQ Farm control-plane - the print settings a filament has in the hub
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Each setting is kept under the name OrcaSlicer and Bambu Studio use for it, so a maker's profile and the profile the
// farm makes speak of the same thing. The Filament page draws its form from this list, the import reads only what is in
// it, and nothing else is accepted when a filament is saved.
//
//   kind   number | percent | text | code (G-code)
//   hf     high-flow nozzles have a value of their own (the second one in OrcaSlicer's lists)
//   each   every value of OrcaSlicer's list gets the same one
export const GROUPS = [
  { id: 'nozzle', label: 'Nozzle temperature' },
  { id: 'bed', label: 'Bed and chamber' },
  { id: 'flow', label: 'Flow' },
  { id: 'cooling', label: 'Cooling' },
  { id: 'retraction', label: 'Retraction' },
  { id: 'material', label: 'Material' },
  { id: 'gcode', label: 'G-code' }
];

const n = (key, group, label, unit, min, max, more = {}) => ({ key, group, label, unit, min, max, kind: 'number', ...more });

export const FIELDS = [
  n('nozzle_temperature_range_low', 'nozzle', 'Lowest', '°C', 0, 500),
  n('nozzle_temperature_range_high', 'nozzle', 'Highest', '°C', 0, 500),
  n('nozzle_temperature_initial_layer', 'nozzle', 'First layer', '°C', 0, 500, { hf: true }),
  n('nozzle_temperature', 'nozzle', 'Other layers', '°C', 0, 500, { hf: true }),

  n('textured_plate_temp_initial_layer', 'bed', 'Textured PEI, first layer', '°C', 0, 200),
  n('textured_plate_temp', 'bed', 'Textured PEI', '°C', 0, 200),
  n('hot_plate_temp_initial_layer', 'bed', 'Smooth PEI, first layer', '°C', 0, 200),
  n('hot_plate_temp', 'bed', 'Smooth PEI', '°C', 0, 200),
  n('cool_plate_temp_initial_layer', 'bed', 'Cool plate, first layer', '°C', 0, 200),
  n('cool_plate_temp', 'bed', 'Cool plate', '°C', 0, 200),
  n('eng_plate_temp_initial_layer', 'bed', 'Engineering plate, first layer', '°C', 0, 200),
  n('eng_plate_temp', 'bed', 'Engineering plate', '°C', 0, 200),
  n('supertack_plate_temp_initial_layer', 'bed', 'Cool plate SuperTack, first layer', '°C', 0, 200),
  n('supertack_plate_temp', 'bed', 'Cool plate SuperTack', '°C', 0, 200),
  n('chamber_temperature', 'bed', 'Chamber', '°C', 0, 120),

  n('filament_flow_ratio', 'flow', 'Flow ratio', '', 0.1, 2, { hf: true }),
  n('filament_max_volumetric_speed', 'flow', 'Max volumetric speed', 'mm³/s', 0.1, 200, { hf: true }),
  n('pressure_advance', 'flow', 'Pressure advance', '', 0, 2),

  n('fan_min_speed', 'cooling', 'Part fan, lowest', '%', 0, 100),
  n('fan_max_speed', 'cooling', 'Part fan, highest', '%', 0, 100),
  n('overhang_fan_speed', 'cooling', 'Part fan, overhangs', '%', 0, 100),
  n('additional_cooling_fan_speed', 'cooling', 'Side fan', '%', 0, 100),
  n('close_fan_the_first_x_layers', 'cooling', 'Fan off for the first', 'layers', 0, 100),
  n('fan_cooling_layer_time', 'cooling', 'Fan speeds up under', 's', 0, 1000),
  n('slow_down_layer_time', 'cooling', 'Print slows down under', 's', 0, 1000),
  n('slow_down_min_speed', 'cooling', 'Slowest speed', 'mm/s', 0, 1000),

  n('filament_retraction_length', 'retraction', 'Length', 'mm', 0, 50),
  n('filament_retraction_speed', 'retraction', 'Speed', 'mm/s', 0, 500),
  n('filament_deretraction_speed', 'retraction', 'Speed back in', 'mm/s', 0, 500),
  n('filament_z_hop', 'retraction', 'Z hop', 'mm', 0, 10),

  n('filament_density', 'material', 'Density', 'g/cm³', 0.1, 20),
  n('filament_diameter', 'material', 'Diameter', 'mm', 0.5, 5),
  { key: 'filament_shrink', group: 'material', label: 'Shrinkage', unit: '%', min: 50, max: 150, kind: 'percent' },
  n('filament_cost', 'material', 'Cost', 'per kg', 0, 100000),
  n('temperature_vitrification', 'material', 'Softens at', '°C', 0, 400),
  n('required_nozzle_HRC', 'material', 'Nozzle hardness needed', 'HRC', 0, 100),
  n('filament_dev_ams_drying_temperature', 'material', 'Drying', '°C', 0, 200, { each: true }),
  n('filament_dev_ams_drying_time', 'material', 'Drying time', 'h', 0, 100, { each: true }),

  { key: 'filament_start_gcode', group: 'gcode', label: 'When this filament starts', kind: 'code' },
  { key: 'filament_end_gcode', group: 'gcode', label: 'When this filament ends', kind: 'code' }
];

export const FIELD = new Map(FIELDS.map((f) => [f.key, f]));

/** The kinds of filament OrcaSlicer and Bambu Studio know (filament_type). A kind they don't know makes a printer
 *  refuse the slot, so it is picked, never typed. */
export const TYPES = ['PLA', 'PLA-CF', 'PLA-AERO', 'PETG', 'PETG-CF', 'PCTG', 'ABS', 'ABS-GF', 'ASA', 'ASA-CF', 'ASA-AERO', 'TPU',
  'TPU-AMS', 'PC', 'PA', 'PA-CF', 'PA-GF', 'PA6-CF', 'PA6-GF', 'PET-CF', 'PPA-CF', 'PPA-GF', 'PPS', 'PPS-CF', 'PP', 'PP-CF', 'PP-GF', 'PE',
  'PE-CF', 'PHA', 'EVA', 'HIPS', 'PVA', 'BVOH'];

/** One setting's value, checked: { value } (a string, '' for none) or { error }. */
export function checkValue(key, raw) {
  const f = FIELD.get(key);
  if (!f) return { error: `there is no setting called ${key}` };
  if (raw === null || raw === undefined || raw === '') return { value: '' };
  if (f.kind === 'code') {
    const s = String(raw).replace(/\r\n?/g, '\n');
    return s.length > 8000 ? { error: `${f.label}: that is too long` } : { value: s };
  }
  const s = String(raw).trim().replace(/%$/, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { error: `${f.label}: "${String(raw).slice(0, 40)}" is not a number` };
  const v = Number(s);
  if (v < f.min || v > f.max) return { error: `${f.label} goes from ${f.min} to ${f.max}${f.unit ? ' ' + f.unit : ''}` };
  return { value: String(v) };
}

/** A set of settings ({ key: value, hf: { key: value } }), checked. */
export function checkSettings(raw) {
  const out = {}, hf = {};
  if (raw === null || raw === undefined) return { settings: out };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'settings must be an object' };
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'hf') continue;
    const r = checkValue(k, v);
    if (r.error) return r;
    if (r.value !== '') out[k] = r.value;
  }
  for (const [k, v] of Object.entries(raw.hf && typeof raw.hf === 'object' ? raw.hf : {})) {
    if (!FIELD.get(k)?.hf) return { error: `${k} has no value of its own for high-flow nozzles` };
    const r = checkValue(k, v);
    if (r.error) return r;
    if (r.value !== '') hf[k] = r.value;
  }
  if (Object.keys(hf).length) out.hf = hf;
  const low = Number(out.nozzle_temperature_range_low), high = Number(out.nozzle_temperature_range_high);
  if (low && high && low > high) return { error: 'the lowest nozzle temperature is above the highest' };
  return { settings: out };
}
