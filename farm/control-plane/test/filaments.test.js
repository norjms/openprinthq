// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { FIELD, FIELDS, GROUPS, checkValue, checkSettings } from '../src/filament-fields.js';
import {
  fullName, filamentId, checkFilament, presetParts, basesOf, defaultBase, fits, settle, orcaProfiles, orcaVendor, cloudPreset, written, syncOne, cloudWhy, knownId, withIncludes, slotFilaments, slotList
} from '../src/filaments.js';
import { printerTypes, registerFilamentRoutes } from '../src/filament-routes.js';
import { filamentLibrary, polymakerEntries, filesFor } from '../src/filament-library.js';
import { orcaPrinterPreset } from '../src/orcaslicer.js';
import { farmNeeds } from '../src/rights.js';

const bundled = {
  printer: ['Bambu Lab H2C 0.2 nozzle', 'Bambu Lab H2C 0.4 nozzle', 'Bambu Lab H2C 0.6 nozzle', 'Snapmaker U1 (0.4 nozzle)', 'Prusa MK4S 0.4 nozzle', 'Prusa MK4S HF0.4 nozzle'].map((name) => ({ name })),
  filament: [
    { name: 'Generic PLA @BBL H2C 0.2 nozzle', filament_type: 'PLA', compatible_printers: ['Bambu Lab H2C 0.2 nozzle'] },
    { name: 'Generic PLA @BBL H2C', filament_type: 'PLA', compatible_printers: ['Bambu Lab H2C 0.4 nozzle', 'Bambu Lab H2C 0.6 nozzle'] },
    { name: 'Generic PLA @System', filament_type: 'PLA', compatible_printers: [] },
    { name: 'Generic PLA Silk @System', filament_type: 'PLA', compatible_printers: [] },
    { name: 'Generic PETG @System', filament_type: 'PETG', compatible_printers: [] },
    { name: 'Maker PLA @BBL H2C', filament_type: 'PLA', compatible_printers: ['Bambu Lab H2C 0.4 nozzle'] }
  ]
};
const PROFILES = {
  'Generic PLA @BBL H2C': { name: 'x', type: 'filament', inherits: '', filament_id: 'GFL99', nozzle_temperature: ['220', '220', '220', '220'], nozzle_temperature_initial_layer: ['220', '220', '220', '220'],
    nozzle_temperature_range_low: ['190'], nozzle_temperature_range_high: ['240'], filament_max_volumetric_speed: ['12', '20', '12', '20'], enable_pressure_advance: ['0'], pressure_advance: ['0.02'],
    filament_start_gcode: ['; start\nM104 "x"\n'], filament_extruder_variant: ['Direct Drive Standard', 'Direct Drive High Flow'], chamber_temperature: ['0'], filament_shrink: ['100%'], some_orca_only_key: ['1'] },
  'Generic PLA @System': { nozzle_temperature: ['210'], filament_max_volumetric_speed: ['12'], compatible_printers: ['nobody'] }
};
PROFILES['Generic PLA @BBL H2C 0.2 nozzle'] = { ...PROFILES['Generic PLA @BBL H2C'], filament_max_volumetric_speed: ['2', '2', '2', '2'] };
const resolve = async (n) => PROFILES[n] || PROFILES['Generic PLA @System'];
const pla = (more = {}) => ({ vendor: 'North Shore', name: 'Matte PLA', type: 'PLA', filament_id: 'P1234567', to_bambu: true, support: false, printers: {},
  settings: { nozzle_temperature: '215', filament_max_volumetric_speed: '18', filament_shrink: '99.5', hf: { filament_max_volumetric_speed: '30' } }, ...more });

test('names carry the maker once, and ids are the slicers\' own kind', () => {
  assert.equal(fullName({ vendor: 'North Shore', name: 'Matte PLA' }), 'North Shore Matte PLA');
  assert.equal(fullName({ vendor: 'North Shore', name: 'North Shore Matte PLA' }), 'North Shore Matte PLA');
  const id = filamentId('North Shore Matte PLA');
  assert.match(id, /^P[0-9a-f]{7}$/);
  assert.equal(filamentId('north shore matte pla'), id);
  assert.notEqual(filamentId('North Shore Matte PLA', (x) => x === id), id);
});

test('every setting has a group, and its values are checked', () => {
  for (const f of FIELDS) assert.ok(GROUPS.some((g) => g.id === f.group), f.key);
  assert.equal(FIELD.size, FIELDS.length);
  assert.deepEqual(checkValue('nozzle_temperature', ' 215 '), { value: '215' });
  assert.deepEqual(checkValue('filament_shrink', '99,5%'), { value: '99.5' });
  assert.match(checkValue('nozzle_temperature', '900').error, /0 to 500/);
  assert.match(checkValue('nozzle_temperature', '21O').error, /not a number/);
  assert.match(checkValue('post_process', 'rm').error, /no setting/);
  assert.match(checkSettings({ hf: { fan_max_speed: '3' } }).error, /high-flow/);
  assert.match(checkSettings({ nozzle_temperature_range_low: '240', nozzle_temperature_range_high: '200' }).error, /above/);
});

test('a filament is checked before it is kept', () => {
  assert.match(checkFilament({ name: 'x', type: 'PLA' }).error, /who makes it/);
  assert.match(checkFilament({ vendor: 'A', name: 'B @ C', type: 'PLA' }).error, /can't have @/);
  assert.match(checkFilament({ vendor: 'A', name: 'B', type: 'WOOD' }).error, /kind of filament/);
  const { filament } = checkFilament({ vendor: ' A ', name: 'B', type: 'PLA', settings: { nozzle_temperature: 215, fan_max_speed: '' }, printers: { 'Bambu Lab H2C': {}, 'Snapmaker U1': { nozzle_temperature: '220' } }, source: { kind: 'file', name: 'a.json', url: 'javascript:x' } });
  assert.deepEqual(filament.settings, { nozzle_temperature: '215' });
  assert.deepEqual(Object.keys(filament.printers), ['Snapmaker U1']);
  assert.equal(filament.source.url, null);
  assert.equal(filament.to_bambu, true);
});

test('printer presets split into model and nozzle', () => {
  assert.deepEqual(presetParts('Bambu Lab H2C 0.4 nozzle'), { model: 'Bambu Lab H2C', nozzle: '0.4 nozzle' });
  assert.deepEqual(presetParts('Snapmaker U1 (0.4 nozzle)'), { model: 'Snapmaker U1', nozzle: '0.4 nozzle' });
  assert.deepEqual(presetParts('Prusa MK4S HF0.4 nozzle'), { model: 'Prusa MK4S', nozzle: 'HF0.4 nozzle' });
});

test('a printer builds on the slicer\'s profile for it, else on the one for any printer', () => {
  assert.deepEqual(basesOf(bundled).map((b) => b.name), ['Generic PETG', 'Generic PLA', 'Generic PLA Silk']);
  assert.equal(defaultBase(bundled, 'PLA-CF'), 'Generic PLA');
  assert.deepEqual(fits(bundled, 'Generic PLA', 'Bambu Lab H2C').map((g) => [g.profile, g.nozzles]), [['Generic PLA @BBL H2C', ['0.4 nozzle', '0.6 nozzle']], ['Generic PLA @BBL H2C 0.2 nozzle', ['0.2 nozzle']]]);
  assert.deepEqual(fits(bundled, 'Generic PLA', 'Snapmaker U1').map((g) => g.profile), ['Generic PLA @System']);
  assert.deepEqual(fits(bundled, 'Generic PLA', 'Bambu Lab P3C'), []);
});

test('the filament\'s values replace the profile\'s, nozzle by nozzle', () => {
  const s = settle(pla({ printers: { 'Bambu Lab H2C': { nozzle_temperature: '225', pressure_advance: '0.03' } } }), 'Bambu Lab H2C', PROFILES['Generic PLA @BBL H2C']);
  assert.deepEqual(s.nozzle_temperature, ['225', '225', '225', '225']);
  assert.deepEqual(s.filament_max_volumetric_speed, ['18', '30', '18', '30']);
  assert.deepEqual(s.enable_pressure_advance, ['1']);
  assert.deepEqual(s.filament_shrink, ['99.5%']);
  assert.equal(s.filament_id, undefined);
  const wide = settle(pla({ settings: { nozzle_temperature: '260' } }), 'x', PROFILES['Generic PLA @BBL H2C']);
  assert.deepEqual(wide.nozzle_temperature_range_high, ['260']);
});

test('a profile takes its nozzles\' values from the template it includes, and keeps its own', async () => {
  const p = await withIncludes({ include: ['dual'], filament_flow_ratio: ['0.99', '0.98'], filament_z_hop: ['nil'], filament_extruder_variant: ['Direct Drive Standard'], name: 'x' },
    async () => ({ name: 'dual', filament_flow_ratio: ['0.95', '0.95'], filament_z_hop: ['0.4', '0.4'], filament_extruder_variant: ['Direct Drive Standard', 'Direct Drive High Flow'], min_temperature_when_ec: ['1'] }));
  assert.deepEqual(p, { name: 'x', filament_flow_ratio: ['0.99', '0.98'], filament_z_hop: ['0.4', '0.4'], filament_extruder_variant: ['Direct Drive Standard', 'Direct Drive High Flow'], min_temperature_when_ec: ['1'] });
});

test('a profile for high-flow nozzles alone gets their values', () => {
  const s = settle(pla(), 'Prusa MK4S', { filament_max_volumetric_speed: ['11.5'] }, true);
  assert.deepEqual(s.filament_max_volumetric_speed, ['30']);
});

test('OrcaSlicer gets a vendor of complete system profiles', async () => {
  const files = await orcaProfiles(pla(), ['Bambu Lab H2C', 'Snapmaker U1'], bundled, resolve);
  assert.deepEqual(files.map((f) => f.name), ['North Shore Matte PLA @Bambu Lab H2C', 'North Shore Matte PLA @Bambu Lab H2C 0.2 nozzle', 'North Shore Matte PLA @Snapmaker U1']);
  for (const { profile, name } of files) {
    assert.equal(profile.name, name);
    assert.equal(profile.from, 'system');
    assert.equal(profile.inherits, undefined);
    assert.equal(profile.filament_id, 'P1234567');
    assert.deepEqual(profile.filament_vendor, ['North Shore']);
  }
  assert.deepEqual(files[0].profile.compatible_printers, ['Bambu Lab H2C 0.4 nozzle', 'Bambu Lab H2C 0.6 nozzle']);
  assert.deepEqual(files[2].profile.compatible_printers, ['Snapmaker U1 (0.4 nozzle)']);
  assert.equal(new Set(files.map((f) => f.profile.setting_id)).size, 3);
  const v = orcaVendor(files, 12345);
  assert.equal(v.index.version, '01.01.23.45');
  assert.deepEqual(v.index.filament_list[0], { name: files[0].name, sub_path: files[0].sub_path });
  for (const f of files) assert.match(f.sub_path, /^filament\/[^/\\]+\.json$/);
});

test('a filament the slicer has under its maker\'s name is in its list once', async () => {
  const lib = { printer: bundled.printer, filament: [...bundled.filament, { name: 'Maker PCTG-CF @System', filament_type: 'PCTG-CF', compatible_printers: [] }, { name: 'Maker PCTG-CF @U1', filament_type: 'PCTG-CF', compatible_printers: ['Snapmaker U1 (0.4 nozzle)'] }] };
  const own = async () => ({ filament_type: ['PCTG-CF'], nozzle_temperature: ['270'] });
  const f = pla({ vendor: 'Maker Co', name: 'PCTG-CF', type: 'PCTG', base: 'Maker PCTG-CF', settings: {} });
  const files = await orcaProfiles(f, ['Bambu Lab H2C', 'Snapmaker U1', 'Prusa MK4S'], lib, own);
  assert.deepEqual(files.map((x) => x.name), ['Maker PCTG-CF @Bambu Lab H2C']);
  assert.equal(files[0].profile.filament_id, 'P1234567');
  assert.deepEqual(files[0].profile.filament_type, ['PCTG-CF']);
  assert.deepEqual(files[0].profile.nozzle_temperature, ['270']);
  // Changed for another printer, it goes there too, by its full name where the slicer's own for that printer stays.
  const more = await orcaProfiles({ ...f, printers: { 'Snapmaker U1': { nozzle_temperature: '275' }, 'Prusa MK4S': { nozzle_temperature: '265' } } }, ['Snapmaker U1', 'Prusa MK4S'], lib, own);
  assert.deepEqual(more.map((x) => x.name), ['Maker Co PCTG-CF @Snapmaker U1', 'Maker PCTG-CF @Prusa MK4S']);
  const p = await cloudPreset(f, 'Bambu Lab H2C', lib, own);
  assert.deepEqual([p.name, p.setting.filament_type, p.setting.filament_vendor], ['Maker Co PCTG-CF @Bambu Lab H2C', 'PCTG', '"Maker Co"']);
});

test('Bambu\'s cloud gets a preset of its own, written as the slicers write one', async () => {
  const p = await cloudPreset(pla(), 'Bambu Lab H2C', bundled, resolve);
  assert.equal(p.name, 'North Shore Matte PLA @Bambu Lab H2C');
  assert.equal(p.base_id, '');
  assert.equal(p.setting.inherits, '');
  assert.equal(p.setting.filament_id, 'P1234567');
  assert.equal(p.setting.nozzle_temperature, '215,215,215,215');
  assert.equal(p.setting.filament_max_volumetric_speed, '18,30,18,30');
  assert.equal(p.setting.compatible_printers, '"Bambu Lab H2C 0.4 nozzle";"Bambu Lab H2C 0.6 nozzle"');
  assert.equal(p.setting.filament_vendor, '"North Shore"');
  assert.equal(p.setting.filament_type, 'PLA');
  assert.equal(p.setting.filament_start_gcode, '"; start\\nM104 \\"x\\"\\n"');
  assert.equal(p.setting.chamber_temperatures, '0');
  assert.equal(p.setting.some_orca_only_key, undefined);
  assert.equal(written('filament_type', ['']), '""');
  // A printer OrcaSlicer doesn't know.
  assert.equal((await cloudPreset(pla(), 'Bambu Lab P3C', bundled, resolve)).setting.compatible_printers, '"Bambu Lab P3C 0.4 nozzle"');
});

// A Bambu account to try against.
function account(have = []) {
  const presets = [...have], calls = [];
  let n = 0;
  return {
    presets, calls, fail: null,
    list: async () => presets,
    create: async function (p) {
      calls.push('create ' + p.name);
      if (this.fail) throw Object.assign(new Error(this.fail[1]), { status: this.fail[0] });
      presets.push({ setting_id: `PFUS${++n}`, name: p.name, filament_id: p.setting.filament_id });
      return { setting_id: `PFUS${n}` };
    },
    remove: async (id) => { calls.push('remove ' + id); presets.splice(presets.findIndex((p) => p.setting_id === id), 1); }
  };
}
const make = (f) => (m) => cloudPreset(f, m, bundled, resolve);
const H = 'Bambu Lab H2C', P = 'Bambu Lab P3C';

test('a filament is sent once per kind of printer, again when it changes, and taken back when it goes', async () => {
  const c = account(), f = pla();
  const first = await syncOne(f, [H, P], {}, c, make(f));
  assert.deepEqual(Object.values(first).map((r) => r.state), ['on', 'on']);
  assert.equal(c.calls.length, 2);
  await syncOne(f, [H, P], first, c, make(f));
  assert.equal(c.calls.length, 2);
  const g = pla({ printers: { [H]: { nozzle_temperature: '230' } } });
  const next = await syncOne(g, [H, P], first, c, make(g));
  assert.deepEqual(c.calls.slice(2), ['remove PFUS1', `create North Shore Matte PLA @${H}`]);
  assert.equal(c.presets.length, 2);
  assert.deepEqual(await syncOne({ ...g, deleted: true }, [H, P], next, c, make(g)), {});
  assert.equal(c.presets.length, 0);
});

test('presets somebody else made are left alone', async () => {
  const own = { setting_id: 'PFUSmine', name: `North Shore Matte PLA @${H}`, filament_id: 'Pabcdef0' };
  const c = account([own]), f = pla();
  assert.equal(knownId({ ...f, bambu: {} }, c.presets), 'Pabcdef0');
  const r = await syncOne(f, [H, P], {}, c, make(f));
  assert.equal(r[H].state, 'theirs');
  assert.equal(r[P].state, 'on');
  await syncOne({ ...f, deleted: true }, [H, P], r, c, make(f));
  assert.deepEqual(c.presets, [own]);
});

test('what fails is said in words and tried again', async () => {
  const c = account(), f = pla();
  c.fail = [502, 'Failed to create setting: code 14 limit exceeded'];
  let r = await syncOne(f, [H], {}, c, make(f));
  assert.equal(r[H].why, 'full');
  c.fail = null;
  r = await syncOne(f, [H], r, c, make(f));
  assert.equal(r[H].state, 'on');
  // Signed out: no point in asking for the next one.
  c.fail = [401, 'Not authenticated'];
  const n = c.calls.length;
  const g = pla({ name: 'Other PLA' });
  r = await syncOne(g, [H, P], {}, c, make(g));
  assert.equal(c.calls.length, n + 1);
  assert.deepEqual([r[H].why, r[P].why], ['signed_out', 'signed_out']);
  assert.equal(cloudWhy(502, 'x').why, 'later');
});

test('an answer lost on the way does not leave a stranger behind', async () => {
  const c = account(), f = pla();
  const real = c.create;
  c.create = async (p) => { await real.call(c, p); throw Object.assign(new Error('Request failed'), { status: 502 }); };
  let r = await syncOne(f, [H], {}, c, make(f));
  assert.equal(r[H].state, 'failed');
  c.create = real;
  r = await syncOne(f, [H], r, c, make(f));
  assert.equal(r[H].state, 'on');
  assert.equal(c.presets.length, 1);
});

test('the farm\'s printers become kinds of printer', () => {
  const t = printerTypes([
    { id: 1, model: 'O1C2', connection_type: 'bambu' }, { id: 2, model: 'N11', connection_type: 'bambu' }, { id: 3, model: 'H2C', connection_type: 'bambu' },
    { id: 4, model: 'MK4S', name: 'MK4S', connection_type: 'prusalink' }, { id: 5, model: 'something', connection_type: 'klipper' }, { id: 6, model: 'H2C', is_active: false }
  ], orcaPrinterPreset, bundled);
  assert.deepEqual(t, [{ model: H, count: 2, bambu: true, sliced: true }, { model: P, count: 1, bambu: true, sliced: false }, { model: 'Prusa MK4S', count: 1, bambu: false, sliced: true }]);
});

test('watching is enough to read filaments, changing them needs control', () => {
  assert.deepEqual(farmNeeds('GET', '/api/filaments'), ['watch']);
  for (const [m, p] of [['POST', '/api/filaments'], ['PUT', '/api/filaments/:id'], ['DELETE', '/api/filaments/:id'], ['POST', '/api/filaments/send']]) assert.deepEqual(farmNeeds(m, p), ['control']);
});

// ---------- the routes, with a table, an engine and a slicing service that are not real ----------
function fakePool() {
  let rows = [], id = 0, bundle = null;
  const copy = (r) => structuredClone(r);
  return {
    get rows() { return rows; },
    async query(sql, a = []) {
      if (/^\s*INSERT INTO farm_filament_bundle/.test(sql)) { bundle = bundle ? { revision: bundle.revision + (bundle.hash === a[1] ? 0 : 1), hash: a[1] } : { revision: 1, hash: a[1] }; return { rows: [bundle] }; }
      if (/^\s*INSERT/.test(sql)) {
        const k = ['user_id', 'filament_id', 'vendor', 'name', 'type', 'base', 'support', 'to_bambu', 'settings', 'printers', 'source', 'created_by'];
        const r = { id: ++id, bambu: {}, deleted_at: null, updated_at: new Date(id), ...Object.fromEntries(k.map((x, i) => [x, a[i]])) };
        rows.push(r); return { rows: [copy(r)] };
      }
      if (/^UPDATE .* SET vendor/.test(sql.trim())) {
        const r = rows.find((x) => x.id === a[0]);
        ['vendor', 'name', 'type', 'base', 'support', 'to_bambu', 'settings', 'printers', 'source'].forEach((x, i) => { r[x] = a[i + 1]; });
        r.updated_at = new Date(); return { rows: [copy(r)] };
      }
      if (/SET bambu/.test(sql)) { rows.find((x) => x.id === a[0]).bambu = a[1]; return { rows: [] }; }
      if (/SET filament_id/.test(sql)) { rows.find((x) => x.id === a[0]).filament_id = a[1]; return { rows: [] }; }
      if (/SET deleted_at/.test(sql)) { const r = rows.find((x) => x.id === a[0] && x.user_id === a[1] && !x.deleted_at); if (r) r.deleted_at = new Date(); return { rowCount: r ? 1 : 0 }; }
      if (/^DELETE/.test(sql)) { rows = rows.filter((x) => (/id = \$1$/.test(sql) && !/user_id/.test(sql) ? x.id !== a[0] : !(x.user_id === a[0] && x.deleted_at))); return { rows: [] }; }
      if (/WHERE id = \$1/.test(sql)) return { rows: rows.filter((x) => x.id === a[0]).map(copy) };
      return { rows: rows.filter((x) => x.user_id === a[0] && (!/deleted_at IS NULL/.test(sql) || !x.deleted_at)).map(copy) };
    }
  };
}
function farm() {
  const app = Fastify(), pool = fakePool(), cloud = account();
  const ok = (d, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(d) });
  const fetchImpl = async (url, o = {}) => {
    if (url.endsWith('/profiles/bundled')) return ok(bundled);
    if (url.endsWith('/profiles/resolve')) return ok({ profile: await resolve(JSON.parse(o.body).profile.inherits) });
    if (url.endsWith('/cloud/status')) return ok({ is_authenticated: true, sign_in_expired: false });
    if (url.endsWith('/cloud/settings')) return o.method === 'POST' ? ok(await cloud.create(JSON.parse(o.body))) : ok({ filament: [...cloud.presets.map((p) => ({ ...p, is_custom: true })), { setting_id: 'GFSL99', name: 'Generic PLA', is_custom: false }] });
    if (o.method === 'DELETE') { await cloud.remove(url.split('/').pop()); return ok({ success: true }); }
    throw new Error('asked for ' + url);
  };
  const f = registerFilamentRoutes(app, {
    pool, fetchImpl, pause: 0, requireUser: async () => ({ id: 7, email: 'a@example.com' }), actorName: (u) => u.email, engineOf: async () => 'http://engine', slicerUrl: 'http://slicer',
    printersOf: async () => [{ id: 1, model: 'O1C2', connection_type: 'bambu' }, { id: 2, model: 'N11', connection_type: 'bambu' }], presetOf: orcaPrinterPreset, library: {}
  });
  return { app, pool, cloud, idle: () => f.kick(7) };
}

test('added on the page, a filament is in the Bambu account and in the slicer\'s vendor', async () => {
  const { app, pool, cloud, idle } = farm();
  const send = async (method, url, payload) => { const r = await app.inject({ method, url, payload }); return { code: r.statusCode, body: r.json() }; };
  const added = await send('POST', '/api/filaments', { vendor: 'North Shore', name: 'Matte PLA', type: 'PLA', settings: { nozzle_temperature: '215' } });
  assert.equal(added.code, 201);
  await idle();
  assert.deepEqual(cloud.presets.map((p) => p.name).sort(), [`North Shore Matte PLA @${H}`, `North Shore Matte PLA @${P}`]);
  assert.equal((await send('POST', '/api/filaments', { vendor: 'north shore', name: 'matte pla', type: 'PLA' })).code, 409);
  assert.equal((await send('POST', '/api/filaments', { vendor: 'x', name: 'y', type: 'nope' })).code, 400);

  const page = (await send('GET', '/api/filaments')).body;
  assert.deepEqual(page.printers.map((p) => [p.model, p.high_flow, p.sliced]), [[H, true, true], [P, false, false]]);
  assert.equal(page.filaments[0].bambu[H].state, 'on');
  assert.equal(page.filaments[0].bambu[H].setting_id, undefined);
  assert.equal(page.bambu.signed_in, true);

  const d = (await send('GET', '/api/filaments/defaults?type=PLA')).body;
  assert.equal(d.base, 'Generic PLA');
  assert.equal(d.models[H].settings.filament_max_volumetric_speed, '12');
  assert.equal(d.models[H].settings.hf.filament_max_volumetric_speed, '20');
  assert.equal(d.models[H].settings.pressure_advance, undefined);

  // The slot window's list has it under its maker, beside the slicer's own, which carry the ids Bambu Lab's printers know.
  const slots = (await send('GET', '/api/filaments/slots?printer=1')).body.filaments;
  assert.deepEqual(slots.filter((f) => f.own).map((f) => [f.vendor, f.title, f.id === added.body.filament_id, f.low, f.high]), [['North Shore', 'North Shore Matte PLA', true, 190, 240]]);
  assert.ok(slots.some((f) => f.title === 'Generic PLA' && f.id === 'GFL99' && f.low === 190));
  assert.equal((await send('GET', '/api/filaments/slots?printer=9')).code, 404);

  const v = (await send('GET', '/api/filaments/orca')).body;
  assert.equal(v.vendor, 'OpenPrintHQ');
  assert.equal(v.files.length, 2);
  assert.equal((await send('GET', '/api/filaments/orca?have=' + v.version)).body.current, true);
  const id = added.body.id, f = pool.rows[0].filament_id;
  assert.equal((await send('PUT', `/api/filaments/${id}`, { vendor: 'North Shore', name: 'Matte PLA+', type: 'PLA', settings: { nozzle_temperature: '220' } })).code, 200);
  await idle();
  assert.equal(pool.rows[0].filament_id, f);
  assert.deepEqual(cloud.presets.map((p) => p.name).sort(), [`North Shore Matte PLA+ @${H}`, `North Shore Matte PLA+ @${P}`]);
  assert.notEqual((await send('GET', '/api/filaments/orca')).body.version, v.version);

  assert.equal((await send('DELETE', `/api/filaments/${id}`)).code, 200);
  await idle();
  assert.deepEqual([cloud.presets, pool.rows], [[], []]);
  assert.equal((await send('PUT', `/api/filaments/${id}`, {})).code, 404);
  const several = (await send('POST', '/api/filaments/several', { filaments: [{ vendor: 'A', name: 'B', type: 'PLA' }, { vendor: 'A', name: 'b', type: 'PLA' }] })).body;
  assert.deepEqual([several.added, several.failed[0].name], [1, 'A b']);
  await idle();
  await app.close();
});

// ---------- open collections ----------
test('the collections answer from their own lists and nothing else', async () => {
  const asked = [];
  const index = { presets: [
    { material: 'Tough PLA', slicer: 'BambuStudio', path: 'preset/Tough PLA/BBL/H2C/a.json', compatiblePrinters: [{ fullName: 'Bambu Lab H2C 0.4 nozzle' }] },
    { material: 'Tough PLA', slicer: 'BambuStudio', path: 'preset/Tough PLA/BBL/A1/b.json', compatiblePrinters: [{ fullName: 'Bambu Lab A1 0.4 nozzle' }] },
    { material: 'Evil', slicer: 'x', path: 'preset/../../../etc/passwd.json', compatiblePrinters: [] }
  ] };
  const lib = filamentLibrary({ fetchImpl: async (url) => {
    asked.push(url);
    if (url.endsWith('index.json')) return { ok: true, json: async () => index };
    if (url.includes('openprinttag')) return { ok: true, json: async () => ({ tree: [{ path: 'maker/maker-tough-pla-black.yaml' }, { path: 'maker' }] }) };
    if (new URL(url).hostname === 'api.github.com') return { ok: false, status: 403 };
    return { ok: true, text: async () => '{}' };
  } });
  const hits = await lib.search('tough pla');
  assert.deepEqual(hits.map((h) => [h.source, h.name]), [['polymaker', 'Polymaker Tough PLA'], ['openprinttag', 'Maker Tough PLA Black']]);
  const n = asked.length;
  const got = await lib.files('polymaker', 'Tough PLA', ['Bambu Lab H2C']);
  assert.deepEqual(got.files.map((f) => f.name), ['a.json']);
  assert.equal(asked.length, n + 1);
  assert.equal(new URL(asked.at(-1)).host, 'raw.githubusercontent.com');
  await assert.rejects(lib.files('polymaker', 'Evil', []), /not in the collection/);
  await assert.rejects(lib.files('elsewhere', 'x', []), /not in the collection/);
  assert.equal(filesFor(polymakerEntries(index)[0], ['Prusa MK4S']).length, 2);
});

test('a slot can be set to every filament the slicer has for the printer, whatever nozzle is fitted', async () => {
  const b = {
    printer: ['Bambu Lab H2C 0.4 nozzle', 'Bambu Lab H2C 0.6 nozzle', 'Bambu Lab H2D 0.4 nozzle'].map((name) => ({ name })),
    filament: [
      { name: 'Push Plastic PETG @BBL H2C 0.4 nozzle', filament_type: 'PETG', filament_vendor: 'Push Plastic', compatible_printers: ['Bambu Lab H2C 0.4 nozzle'] },
      { name: 'Generic PETG @BBL H2C', filament_type: 'PETG', filament_vendor: 'Generic', compatible_printers: ['Bambu Lab H2C 0.6 nozzle'] },
      { name: 'Generic PETG @BBL H2C 0.4 nozzle', filament_type: 'PETG', filament_vendor: 'Generic', compatible_printers: ['Bambu Lab H2C 0.4 nozzle'] },
      { name: 'Generic PETG @System', filament_type: 'PETG', filament_vendor: 'Generic', compatible_printers: [] },
      { name: 'eSUN PLA+ @System', filament_type: 'PLA', filament_vendor: 'eSUN', compatible_printers: [] },
      { name: 'Prusament PLA @MK4S', filament_type: 'PLA', filament_vendor: 'Prusa Polymers', compatible_printers: ['Prusa MK4S 0.4 nozzle'] },
      { name: 'Prusa PLA @MK4S', filament_type: 'PLA', filament_vendor: 'Made for Prusa', compatible_printers: ['Prusa MK4S 0.4 nozzle'] },
      { name: 'Bambu PLA Basic @BBL H2D', filament_type: 'PLA', filament_vendor: 'Bambu Lab', compatible_printers: ['Bambu Lab H2D 0.4 nozzle'] }
    ]
  };
  const list = slotFilaments(b, 'Bambu Lab H2C');
  assert.deepEqual(list.map((f) => f.profile), ['Push Plastic PETG @BBL H2C 0.4 nozzle', 'Generic PETG @BBL H2C 0.4 nozzle', 'eSUN PLA+ @System', 'Prusament PLA @MK4S']);
  assert.equal(list[3].vendor, 'Prusament');
  // A printer the slicer has no profiles for (the P3C today) still gets every brand.
  assert.deepEqual(slotFilaments(b, null).map((f) => f.title).sort(), ['Bambu PLA Basic', 'Generic PETG', 'Prusament PLA', 'Push Plastic PETG', 'eSUN PLA+']);
  const own = [{ vendor: 'eSUN', name: 'PLA+', type: 'PLA', base: 'eSUN PLA+', filament_id: 'P0000001', low: 190, high: 230 }];
  const all = slotList(list.map((f, i) => ({ ...f, id: 'OF' + i })), own);
  assert.deepEqual(all.map((f) => [f.vendor, f.title, f.id]), [['Generic', 'Generic PETG', 'OF1'], ['eSUN', 'eSUN PLA+', 'P0000001'], ['Prusament', 'Prusament PLA', 'OF3'], ['Push Plastic', 'Push Plastic PETG', 'OF0']]);
});
