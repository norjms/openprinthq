import test from 'node:test';
import assert from 'node:assert/strict';
import { bareJpeg, cleanPrinter, cleanSpool, cleanStats, cleanStatus, safeName } from '../feed/clean.mjs';
import { findPrivate } from '../tools/private.mjs';

const RAW = {
  id: 8, name: 'H2D', connected: true, state: 'RUNNING', progress: 42, remaining_time: 90, subtask_name: 'Desk hook.gcode.3mf', cover_url: '/api/v1/printers/8/cover?token=abc',
  serial_number: '0948AB123456789', ip_address: '192.168.1.99', access_code: '12345678', gcode_file: '/data/Metadata/plate_1.gcode', wifi_signal: '-50dBm', archive_id: 77, hms_errors: [{ code: '0x1' }],
  temperatures: { nozzle: 219.4, nozzle_target: 220, bed: 60, secret: 5 }, cost: 3.2, user: 'james',
  ams: [{ id: 0, humidity: 12, serial_number: 'AMS0001', tray: [{ id: 0, tray_type: 'PLA', tray_color: 'FF0000FF', tag_uid: 'AABBCCDD00112233', tray_uuid: 'x', tray_info_idx: 'P1234abc', remain: 40 }] }]
};

test('a status keeps what the page shows and drops everything else', () => {
  const s = cleanStatus(RAW), t = JSON.stringify(s);
  assert.equal(s.subtask_name, 'Desk hook');
  assert.equal(s.has_picture, true);
  assert.equal(s.ams[0].tray[0].remain, 40);
  assert.equal(s.ams[0].tray[0].tray_info_idx, null, "a person's own preset id stays home");
  for (const no of ['0948AB', '192.168', '12345678', 'plate_1', 'AMS0001', 'AABBCC', 'james', 'token', 'dBm', '3.2', 'secret']) assert.ok(!t.includes(no), no);
  assert.deepEqual(findPrivate(t), []);
});
test("a finished print's name and picture stay home", () => {
  for (const state of ['FINISH', 'IDLE', 'FAILED']) { const s = cleanStatus({ ...RAW, state }); assert.equal(s.subtask_name, null); assert.equal(s.has_picture, false); }
  assert.equal(cleanStatus({ ...RAW, connected: false }).subtask_name, null);
  assert.equal(cleanStatus({ ...RAW, state: 'PAUSE' }).subtask_name, 'Desk hook');
});
test('a field nobody listed never leaves, whatever it is called', () => {
  const s = cleanStatus({ ...RAW, brand_new_field: 'x', temperatures: { ...RAW.temperatures, new_sensor: 3 } });
  assert.ok(!JSON.stringify(s).includes('new'));
});
test('text in a number or a flag is dropped', () => {
  const s = cleanStatus({ connected: 'yes', state: '<img src=x>', progress: '42', layer_num: 1e99, stg_cur_name: 'a<b' });
  assert.deepEqual([s.connected, s.state, s.progress, s.layer_num, s.stg_cur_name], [null, null, null, null, null]);
});
test('names lose paths, addresses and host names', () => {
  assert.equal(safeName('/home/me/models/Vase.3mf'), 'Vase');
  assert.equal(safeName('C:\\Users\\me\\Clip.gcode.3mf'), 'Clip');
  assert.equal(safeName('u1.lan.example.org'), 'u1');
  assert.equal(safeName('for me@example.com 10.1.2.3 bracket'), 'for bracket');
  assert.equal(safeName('job_192.168.1.50_x'), 'job__x'); assert.equal(safeName('a_AA:BB:CC:DD:EE:FF_b'), 'a__b'); assert.equal(safeName('fe80::1:2:3 x'), 'x');
  assert.equal(safeName('part_0948AB123456789_v2'), 'part__v2'); assert.equal(safeName('hub.example.dev'), 'hub');
  for (const ok of ['Raizer_BL', 'Gift box 2:1 scale', 'Clip v1.2.3', 'M3x12 (x4)', 'Bracket 100-200']) assert.equal(safeName(ok), ok);
  assert.equal(safeName('', 'Print'), 'Print');
  assert.deepEqual(cleanPrinter({ id: 9, name: 'u1.lan.example.org', serial_number: 'S', ip_address: '10.0.0.1', model: 'U1', connection_type: 'klipper' }, 4), { n: 4, name: 'U1', model: 'U1', connection_type: 'klipper', nozzle_count: 1 });
});
test('spools and totals carry no ids, prices or notes', () => {
  const s = cleanSpool({ printer_id: 8, ams_id: 0, tray_id: 1, ams_serial: 'Z' }, { id: 5, brand: 'Bambu Lab', material: 'PLA', rgba: '112233FF', label_weight: 1000, weight_used: 1400, cost_per_kg: 20, note: 'mine', tag_uid: 'AA', storage_location: 'closet' }, 1);
  assert.deepEqual(Object.keys(s).sort(), ['ams_id', 'brand', 'color_name', 'label_weight', 'material', 'printer', 'rgba', 'subtype', 'tray_id', 'weight_used']);
  assert.equal(s.weight_used, 1000);
  const st = cleanStats({ total_prints: 5, total_cost: 99, total_energy_kwh: 4, prints_by_printer: { 8: 3, 77: 2 }, prints_by_filament_type: { PLA: 5, '<b>': 1 } }, (id) => (id === '8' ? 1 : null));
  assert.deepEqual(st.prints_by_printer, { 1: 3 });
  assert.deepEqual(st.prints_by_filament_type, { PLA: 5 });
  assert.ok(!JSON.stringify(st).includes('99'));
});
test('a jpeg loses its metadata and anything after its end', () => {
  const seg = (m, d) => Buffer.concat([Buffer.from([0xff, m, 0, d.length + 2]), Buffer.from(d)]);
  const j = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF\0abcdefghi'), seg(0xe1, 'Exif\0\0GPS home'), seg(0xfe, 'comment'), seg(0xdb, 'q'), seg(0xda, 's'), Buffer.from([1, 2, 3, 0xff, 0xd9]), Buffer.from('trailer')]);
  const b = bareJpeg(j).toString('latin1');
  assert.ok(b.includes('JFIF') && !b.includes('Exif') && !b.includes('comment') && !b.includes('trailer'));
  assert.equal(bareJpeg(Buffer.from('<html>')), null);
});
test('an address is found, a longer row of numbers is not one', () => {
  for (const t of ['at 10.11.12.13', 'http://10.0.0.5:3000/x', 'is 192.168.4.20.', '172.17.0.2,', '192.168.4']) assert.equal(findPrivate(t).length, 1, t);
  assert.deepEqual(findPrivate('0e.0f.10.11.12.13.14.15.16.17'), []);
});
