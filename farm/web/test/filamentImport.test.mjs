// SPDX-License-Identifier: AGPL-3.0-or-later
// Every file here is made up; the shapes are those makers publish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { FIELD } from '../../control-plane/src/filament-fields.js';
import { read, collect, nameParts, kind, printerOf, ImportError } from '../src/lib/filamentImport.js';
import { rows, fromSheet } from '../src/lib/filamentSheet.js';

const go = async (name, body) => read(name, typeof body === 'string' ? strToU8(body) : body, FIELD);
const orca = (name, printer, more = {}) => ({ type: 'filament', name, from: 'User', filament_type: ['PLA'], filament_vendor: ['Example Filament Co.'], filament_id: 'GFL99', compatible_printers: [printer],
  nozzle_temperature: ['215', '220'], nozzle_temperature_initial_layer: ['220'], filament_max_volumetric_speed: ['18', '28'], filament_flow_ratio: ['0.98', 'nil'], filament_shrink: ['100%'],
  pressure_advance: ['0.02'], enable_pressure_advance: ['0'], filament_start_gcode: ['; nothing here\n'], ...more });

test('a profile of Bambu Studio or OrcaSlicer', async () => {
  const { profiles: [p] } = await go('a.json', JSON.stringify(orca('Example Filament Co. Everyday PLA @BBL H2D', 'Bambu Lab H2D 0.4 nozzle')));
  assert.equal(p.vendor, 'Example Filament Co.');
  assert.equal(p.line, 'Everyday PLA');
  assert.equal(p.settings.nozzle_temperature, '215');
  assert.equal(p.settings.filament_shrink, '100');
  assert.deepEqual(p.settings.hf, { nozzle_temperature: '220', filament_max_volumetric_speed: '28' });
  // Turned off, or only a comment: not a setting. Its id is somebody else's and is never taken.
  for (const k of ['pressure_advance', 'filament_start_gcode', 'filament_id']) assert.equal(p.settings[k], undefined);
});

test('a bundle: printers that differ keep their own values', async () => {
  const files = { 'filament/a.json': orca('Everyday PLA @BBL H2D', 'Bambu Lab H2D 0.4 nozzle'), 'filament/b.json': orca('Everyday PLA @BBL P1S', 'Bambu Lab P1S 0.4 nozzle'),
    'filament/c.json': orca('Everyday PLA @BBL A1', 'Bambu Lab A1 0.4 nozzle', { filament_max_volumetric_speed: ['12'] }), 'bundle_structure.json': {}, 'process/p.json': { type: 'process', name: '0.2' } };
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(JSON.stringify(v))])));
  for (const bytes of [zip, zipSync({ 'for Bambu.bbsflmt': zip })]) {
    const { profiles, notes } = await go('everyday.zip', bytes);
    assert.equal(profiles.length, 3);
    const [f, ...none] = collect(profiles);
    assert.equal(none.length, 0);
    assert.equal(f.settings.filament_max_volumetric_speed, '18');
    assert.deepEqual(f.printers, { 'Bambu Lab A1': { filament_max_volumetric_speed: '12' } });
    if (bytes === zip) assert.match(notes[0], /1 other file/);
  }
});

test('a project gives the filaments it was saved with, also from inside a ZIP', async () => {
  const project = zipSync({ 'Metadata/project_settings.config': strToU8(JSON.stringify({ filament_settings_id: ['Everyday PLA', 'Tough PETG'], filament_type: ['PLA', 'PETG'], filament_vendor: ['Example', 'Example'],
    nozzle_temperature: ['215', '245'], printer_settings_id: 'Bambu Lab H2D 0.4 nozzle' })), '3D/3dmodel.model': strToU8('<model/>') });
  for (const bytes of [project, zipSync({ 'x.3mf': project })]) {
    const { profiles } = await go('x.3mf', bytes);
    assert.deepEqual(profiles.map((p) => [p.line, p.type, p.settings.nozzle_temperature]), [['Everyday PLA', 'PLA', '215'], ['Tough PETG', 'PETG', '245']]);
  }
});

test('PrusaSlicer: one preset, and a bundle with inheritance', async () => {
  const one = await go('Everyday PLA.ini', 'filament_type = PLA\nfilament_vendor = Example\ntemperature = 215\nfirst_layer_temperature = 220\nbed_temperature = 60\nextrusion_multiplier = 0.98\nstart_filament_gcode = "M900 K0.05"\n');
  assert.equal(one.profiles[0].line, 'Everyday PLA');
  assert.deepEqual([one.profiles[0].settings.textured_plate_temp, one.profiles[0].settings.pressure_advance, one.profiles[0].settings.filament_flow_ratio], ['60', '0.05', '0.98']);
  const many = await go('b.ini', '[filament:*PLA*]\nfilament_type = PLA\ntemperature = 210\n\n[filament:Example Silk]\ninherits = *PLA*\nfilament_vendor = Example\ntemperature = 225\n\n[print:0.2]\nlayer_height = 0.2\n');
  assert.deepEqual(many.profiles.map((p) => [p.vendor, p.line, p.type, p.settings.nozzle_temperature]), [['Example', 'Silk', 'PLA', '225']]);
});

test('Cura, and a filament for thick wire says so', async () => {
  const { profiles: [p] } = await go('x.xml.fdm_material', `<?xml version="1.0"?><fdmmaterial xmlns="http://www.ultimaker.com/material"><metadata><name><brand>Example</brand><material>PLA</material><color>Red</color><label>Everyday PLA</label></name></metadata>
    <properties><density>1.24</density><diameter>2.85</diameter></properties><settings><setting key="print temperature">210</setting><setting key="heated bed temperature">60</setting>
    <machine><setting key="print temperature">999</setting></machine></settings></fdmmaterial>`);
  assert.deepEqual([p.vendor, p.line, p.type, p.settings.nozzle_temperature, p.settings.hot_plate_temp], ['Example', 'Everyday PLA', 'PLA', '210', '60']);
  assert.match(p.notes[0], /2.85 mm/);
});

test('ranges take the middle and say so', async () => {
  const { profiles: [p] } = await go('x.yaml', 'uuid: 1\nbrand:\n  slug: example\nname: ABS Black\ntype: ABS\nproperties:\n  min_print_temperature: 245\n  max_print_temperature: 265\n  drying_temperature: 75\n  drying_time: 420\n');
  assert.deepEqual([p.settings.nozzle_temperature, p.settings.nozzle_temperature_range_high, p.settings.filament_dev_ams_drying_time], ['255', '265', '7']);
  assert.match(p.notes[0], /245 to 265/);
});

test('what is no filament is refused in words', async () => {
  await assert.rejects(go('p.json', '{"type":"process","name":"0.2"}'), /print settings/);
  await assert.rejects(go('p.json', '{"a":'), /not a complete JSON/);
  await assert.rejects(go('p.docx', 'hello'), /not a kind of file/);
  await assert.rejects(go('p.zip', zipSync({ 'readme.txt': strToU8('hi') })), ImportError);
  await assert.rejects(go('p.zip', strToU8('PK\x03\x04broken')), /could not be unpacked/);
});

test('names and kinds', () => {
  assert.deepEqual(nameParts('PolyLite PLA @BBL X1C', 'Generic'), { vendor: 'Polymaker', line: 'PolyLite PLA' });
  assert.deepEqual(nameParts('eSUN ePLA-Matte', ''), { vendor: 'eSUN', line: 'ePLA-Matte' });
  assert.deepEqual(['PLA+', 'PETG-GF', 'PA6-CF20', 'Nylon', 'PETG HF', 'wood'].map(kind), ['PLA', 'PETG-CF', 'PA6-CF', 'PA', 'PETG', '']);
  assert.deepEqual(printerOf('Snapmaker U1 (0.4 nozzle)'), { model: 'Snapmaker U1', nozzle: '0.4' });
});

test('a data sheet: numbers in its text, not in its test methods', () => {
  const at = (y, ...cells) => cells.map((str, i) => ({ str, transform: [1, 0, 0, 1, 50 + i * 150, y], width: str.length * 5, height: 10 }));
  const lines = rows([...at(700, 'Everyday PLA'), ...at(600, 'Density', 'ISO 1183, 23 °C', 'g/cm3', '1.24'), ...at(580, 'Nozzle temperature', '200-230 °C'), ...at(560, 'Bed temperature', '50-60 °C'), ...at(540, 'Drying', '55 °C for 8 h')]);
  const p = fromSheet(lines, 'Everyday PLA TDS.pdf');
  assert.equal(p.settings.filament_density, '1.24');
  assert.deepEqual([p.settings.nozzle_temperature_range_low, p.settings.nozzle_temperature_range_high], ['200', '230']);
  assert.equal(p.settings.filament_dev_ams_drying_temperature, '55');
});

test('a data sheet that is a real PDF', async () => {
  const text = ['Everyday PLA', 'Density 1.24 g/cm3', 'Nozzle temperature 200-230 °C', 'Bed temperature 50-60 °C'];
  const page = 'BT /F1 12 Tf 50 700 Td ' + text.map((t) => `(${t.replace('°', '\\260')}) Tj 0 -20 Td`).join(' ') + ' ET';
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  let pdf = '%PDF-1.4\n';
  const at = parts.map((p, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj\n${p}\nendobj\n`; return n; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const { profiles: [p] } = await go('Everyday PLA TDS.pdf', pdf);
  assert.equal(p.settings.filament_density, '1.24');
  assert.equal(p.settings.nozzle_temperature_range_high, '230');
  await assert.rejects(go('broken.pdf', '%PDF-1.4 nothing'), /can't open/);
});
