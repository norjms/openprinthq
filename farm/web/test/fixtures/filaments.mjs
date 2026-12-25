// Sample filaments for the Filaments page: the screen checks (farm/e2e/screens) and the demo site (demo/build.mjs) show
// them. Every maker is made up. What the page asks for is what control-plane/src/filament-routes.js answers.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { FIELDS, GROUPS, TYPES } from '../../../control-plane/src/filament-fields.js';

const printerTypes = [
  { model: 'Bambu Lab H2C', count: 3, bambu: true, high_flow: true, sliced: true },
  { model: 'Bambu Lab H2D', count: 1, bambu: true, high_flow: true, sliced: true },
  { model: 'Bambu Lab P2S', count: 2, bambu: true, high_flow: true, sliced: true },
  { model: 'Prusa MK4S', count: 1, bambu: false, high_flow: true, sliced: true },
  { model: 'Snapmaker U1', count: 1, bambu: false, high_flow: false, sliced: true }
];
const sent = (state = 'on', text = '') => Object.fromEntries(printerTypes.filter((p) => p.bambu).map((p) => [p.model, { state, text }]));
const plain = (t, first, bed, flow, more = {}) => ({ nozzle_temperature: String(t), nozzle_temperature_initial_layer: String(first), textured_plate_temp: String(bed), textured_plate_temp_initial_layer: String(bed),
  hot_plate_temp: String(bed), hot_plate_temp_initial_layer: String(bed), filament_max_volumetric_speed: String(flow), ...more });
const filament = (id, vendor, name, type, settings, more = {}) => ({ id, filament_id: 'P00000' + String(id).padStart(2, '0'), vendor, name, type, base: null, support: false, to_bambu: true, settings, printers: {}, source: null, bambu: sent(), updated_at: '2026-12-20T12:00:00Z', ...more });
const filamentList = [
  filament(1, 'Example Filament Co.', 'Everyday PLA', 'PLA', plain(215, 220, 60, 18, { nozzle_temperature_range_low: '200', nozzle_temperature_range_high: '230', filament_flow_ratio: '0.98', filament_density: '1.24', hf: { filament_max_volumetric_speed: '28' } }), { source: { kind: 'file', name: 'Everyday PLA.bbsflmt' }, printers: { 'Bambu Lab H2C': { filament_flow_ratio: '0.96', pressure_advance: '0.022' } } }),
  filament(2, 'Example Filament Co.', 'Tough PETG', 'PETG', plain(245, 250, 75, 14)),
  filament(3, 'North Shore', 'Matte PLA', 'PLA', plain(210, 215, 55, 16), { source: { kind: 'file', name: 'north-shore-matte-tds.pdf' } }),
  filament(4, 'North Shore', 'ASA', 'ASA', plain(260, 260, 100, 16), { source: { kind: 'openprinttag', name: 'OpenPrintTag', license: 'MIT' } }),
  filament(5, 'Harbor Polymers', 'PA-CF 15', 'PA-CF', plain(290, 295, 100, 8), { to_bambu: false, bambu: {} })
];
const bases = ['PLA', 'PLA Silk', 'PLA-CF', 'PETG', 'PETG-CF', 'ABS', 'ASA', 'TPU', 'PC', 'PA', 'PA-CF'].map((n) => ({ name: 'Generic ' + n, type: n.replace(' Silk', '') }));
export const filamentInfo = () => ({ fields: FIELDS, groups: GROUPS, types: TYPES, bases, printers: printerTypes, bambu: { signed_in: true }, filaments: filamentList });
const usual = { ...plain(220, 220, 65, 12), nozzle_temperature_range_low: '190', nozzle_temperature_range_high: '240', cool_plate_temp: '35', cool_plate_temp_initial_layer: '35', eng_plate_temp: '0', eng_plate_temp_initial_layer: '0',
  supertack_plate_temp: '45', supertack_plate_temp_initial_layer: '45', filament_flow_ratio: '0.98', fan_min_speed: '100', fan_max_speed: '100', overhang_fan_speed: '100', additional_cooling_fan_speed: '70',
  close_fan_the_first_x_layers: '1', fan_cooling_layer_time: '100', slow_down_layer_time: '8', slow_down_min_speed: '20', filament_density: '1.24', filament_diameter: '1.75', filament_shrink: '100', filament_cost: '20',
  temperature_vitrification: '45', required_nozzle_HRC: '3', filament_dev_ams_drying_temperature: '55', filament_dev_ams_drying_time: '8' };
export const filamentDefaults = (type) => ({ base: 'Generic ' + (type || 'PLA'), models: Object.fromEntries(printerTypes.map((p, i) => [p.model, { settings: { ...usual, nozzle_temperature: i > 2 ? '215' : '220', hf: p.high_flow ? { filament_max_volumetric_speed: '20' } : {} } }])) });
export const filamentsOnline = [
  { source: 'openprinttag', id: 'example-everyday-pla', name: 'Example Filament Co. Everyday PLA', collection: 'OpenPrintTag', what: 'temperatures and density', license: 'MIT' },
  { source: 'openprinttag', id: 'example-everyday-pla-silk', name: 'Example Filament Co. Everyday PLA Silk', collection: 'OpenPrintTag', what: 'temperatures and density', license: 'MIT' }
];
export const filamentFile = { url: 'https://example.com/everyday-pla.yaml', files: [{ name: 'everyday-pla.yaml', text: 'uuid: 0\nname: Everyday PLA\nbrand:\n  slug: example-filament-co\ntype: PLA\nproperties:\n  density: 1.24\n  min_print_temperature: 200\n  max_print_temperature: 230\n  min_bed_temperature: 50\n  max_bed_temperature: 60\n' }] };

/** The page's answers by address, for the demo. Its printers are the demo's own. */
export function demoAnswers(api) {
  const info = filamentInfo(), kinds = [['Bambu Lab H2C', true, true], ['Bambu Lab H2D', true, true], ['Bambu Lab H3C', true, true], ['Bambu Lab P3C', true, false], ['Prusa MK4S', false, true], ['Snapmaker U1', false, true]];
  const printers = kinds.map(([model, bambu, sliced]) => ({ model, count: 1, bambu, high_flow: model !== 'Snapmaker U1', sliced }));
  const on = Object.fromEntries(printers.filter((p) => p.bambu).map((p) => [p.model, { state: 'on', text: '' }]));
  const one = Object.values(filamentDefaults('PLA').models)[0];
  return {
    [`${api}/filaments`]: { ...info, printers, filaments: info.filaments.map((f) => ({ ...f, bambu: f.to_bambu ? on : {} })) },
    [`${api}/filaments/defaults`]: { base: 'Generic PLA', models: Object.fromEntries(printers.map((p) => [p.model, one])) },
    [`${api}/filaments/online`]: filamentsOnline,
    [`${api}/filaments/online/openprinttag`]: filamentFile
  };
}
