// The demo's stand-in, on the recorded data that is published: what it refuses, what it keeps, and the reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createSim, RESET_MS } from '../src/sim.js';
import { findPrivate } from '../tools/private.mjs';

const text = gunzipSync(readFileSync(new URL('../snapshot/data.json.gz', import.meta.url))).toString();
const allow = JSON.parse(readFileSync(new URL('../tools/private-allow.json', import.meta.url), 'utf8'));
const E = '/apps/farm/api/engine/api/v1', T0 = 500_000 * RESET_MS + 60_000;
const fresh = () => { const s = createSim(JSON.parse(text)); return { s, get: (url, o = {}) => s.handle({ url }, { now: T0, ...o }), send: (method, url, body, o = {}) => s.handle({ method, url, body: body && JSON.stringify(body) }, { now: T0, ...o }) }; };
const kind = (r) => r.headers?.['x-ophq-demo'];

test('the recorded data holds nothing private', () => assert.deepEqual(findPrivate(text, Array.isArray(allow) ? allow : allow.snapshot || Object.keys(allow)), []));

test('every way to act on a printer is refused as a printer action', () => {
  const { send } = fresh();
  for (const [m, p] of [['POST', '/printers/1/print/stop'], ['POST', '/printers/1/print/pause'], ['POST', '/printers/3/print/resume'], ['POST', '/printers/1/gcode'], ['POST', '/printers/1/light?on=true'], ['POST', '/printers/1/clear-plate'],
    ['POST', '/queue/1/start'], ['POST', '/library/files/add-to-queue'], ['POST', '/library/files/3/print'], ['POST', '/archives/3/reprint']]) {
    const r = send(m, E + p, {}); assert.equal(r.status, 403, `${m} ${p}`); assert.equal(kind(r), 'printer', `${m} ${p}`);
  }
});
test('uploads are refused, whatever the address', () => {
  const { send } = fresh();
  for (const p of [`${E}/library/files`, `${E}/archives/upload`, '/api/models/import', '/api/uploads']) { const r = send('POST', p, null); assert.equal(r.status, 403, p); assert.ok(kind(r), p); }
});
test('four loose files; the others belong to a model, and making one is explained', () => {
  const { get, send } = fresh(), d = JSON.parse(get('/api/farm/files').body), files = JSON.parse(get(`${E}/library/files`).body);
  assert.equal(d.loose, 4); assert.equal(Object.keys(d.in_models).length, files.length - 4);
  for (const x of Object.values(d.in_models)) assert.equal(get(`/api/models/${x.model_id}`).status, 200);
  assert.deepEqual(files.filter((f) => !d.in_models[f.id]).map((f) => f.filename), ['desk-caddy-wide-test.stl', 'hex-planter-tall-test.stl', 'parts-bin-no-lip.stl', 'wall-hook-v2.stl']);
  assert.equal(kind(send('POST', '/api/farm/files/make-model', { file_ids: [2] })), 'make'); assert.equal(kind(send('POST', '/api/farm/files', null)), 'upload');
});
test('a write nobody thought of is refused', () => {
  const { send } = fresh();
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const p of ['/api/brand/new/thing', `${E}/something/else`, '/apps/farm/api/api-keys', '/api/keys', '/api/settings/users']) { const r = send(m, p, {}); assert.equal(r.status, 403, `${m} ${p}`); assert.ok(kind(r)); }
});
test('an address the recording does not have answers 404, never an error with details', () => { const { get } = fresh(); for (const p of ['/api/secret', `${E}/users`, '/api/../../etc/passwd']) { const r = get(p); assert.ok([404, 403].includes(r.status), `${p} ${r.status}`); assert.ok((r.body || '').length < 300); } });
test('a page taken out of the sidebar is gone from it, and still there to bring back', () => {
  const { get, send } = fresh(), ids = (u) => JSON.parse(get(u).body).groups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(send('PUT', '/api/me/prefs', { hidden_pages: ['orders', 'settings'] }).status, 200);
  assert.ok(!ids('/api/nav/v1').includes('orders') && ids('/api/nav/v1').includes('settings')); assert.ok(ids('/api/nav/v1?all=true').includes('orders'));
});
test('text size and the aids stay in the browser, and the farm\'s pages follow them', () => {
  const { get, send } = fresh(), look = () => JSON.parse(get('/api/nav/v1').body).look;
  assert.deepEqual(look(), {});
  assert.equal(send('PUT', '/api/me/prefs', { reduce_transparency: 'on', text_scale: 1.2, a11y: ['font', 'nonsense'] }).status, 200);
  assert.deepEqual(look(), { reduce_transparency: 'on', text_scale: 1.2, a11y: ['font'] });
  assert.ok(!JSON.parse(get('/api/nav/v1').body).groups.some((g) => g.items.some((i) => i.id === 'farm-settings')));
});
test('a visitor\'s own colors stay in the browser too, and only colors do', () => {
  const { get, send } = fresh(), look = () => JSON.parse(get('/api/nav/v1').body).look;
  assert.equal(send('PUT', '/api/me/prefs', { accent: '#7C3AED', tint: 'url(x)' }).status, 200);
  assert.deepEqual(look(), { accent: '#7c3aed' });
  send('PUT', '/api/me/prefs', { accent: '' }); assert.deepEqual(look(), {});
});
test('the nozzles of a printer are answered', () => { const n = JSON.parse(fresh().get(`${E}/printers/1/nozzles`).body).nozzles; assert.ok(n.length && n.every((x) => x.diameter_mm > 0)); });
test('everything goes back at the reset', () => {
  const { s, get } = fresh(); const url = `${E}/printers/`;
  const before = get(url).body, n = s.ops.length; s.ops.push({ m: 'POST', u: '/x' });
  const after = s.handle({ url }, { now: T0 + RESET_MS });
  assert.equal(n, 0); assert.equal(s.ops.length, 0); assert.equal(JSON.parse(after.body).length, JSON.parse(before).length);
});
test("the live feed shows the real print's name and picture only while it is printing", () => {
  const { get } = fresh();
  const st = (state) => ({ at: T0 - 1000, state: { status: { 1: { connected: true, state, subtask_name: 'Real part', has_picture: true, temperatures: {}, ams: [], vt_tray: [] } }, spools: [], stats: {}, cameras: false, cams: [], pics: [1] } });
  assert.equal(JSON.parse(get(`${E}/printers/1/status`, { feed: st('RUNNING') }).body).subtask_name, 'Real part');
  assert.ok(!get(`${E}/printers/1/status`, { feed: { at: T0, state: { status: { 1: { connected: true, state: 'FINISH', subtask_name: null } } } } }).body.includes('Real part'));
  for (const p of [`${E}/archives/`, '/api/models', `${E}/library/files`, '/api/orders']) assert.ok(!(get(p, { feed: st('RUNNING') }).body || '').includes('Real part'), p);
});
test('no camera picture when cameras are off', () => { const { get } = fresh(); const r = get('/apps/farm/api/cameras/frame.jpeg?src=p1', { feed: { at: T0, state: { status: {}, cameras: false, cams: [1], pics: [] } } }); assert.match(r.body, /<svg/); assert.ok(!r.feed); });
test('a camera that is on but has no picture yet says so on every page; one that is off says off', () => {
  const { get } = fresh(), feed = { at: T0, state: { status: {}, cameras: true, cams: [3], starting: [1], pics: [] } };
  for (const [n, name] of [[1, 'H2D'], [5, 'H2C']]) for (const p of [`${E}/printers/${n}/camera/snapshot`, `/apps/farm/api/cameras/frame.jpeg?src=p${n}`, `/api/mobile/v1/printers/${name}/snapshot`]) {
    const r = get(p, { feed }); assert.equal(r.sign, n === 1 ? 'starting' : 'off', p); assert.match(r.body, n === 1 ? />starting</ : />off</);
  }
  assert.equal(get(`${E}/printers/3/camera/snapshot`, { feed }).feed, 'cam');
  assert.equal(get(`${E}/printers/1/camera/snapshot`, { feed: { at: T0, state: { ...feed.state, cameras: false } } }).sign, 'off');
});

// ---- every page says what the printer is doing, whatever that is ----
const base = { connected: true, temperatures: { nozzle: 31, nozzle_target: 0, bed: 27, bed_target: 0 }, ams: [], vt_tray: [], awaiting_plate_clear: false };
const feedOf = (one) => ({ at: T0 - 5000, state: { status: { 1: { ...base, ...one }, 2: { ...base, state: 'IDLE', progress: 0, remaining_time: 0, layer_num: 0, total_layers: 0, subtask_name: null } }, spools: [], stats: { total_prints: 7 }, cameras: false, cams: [], pics: [1] } });
const where = (get, feed) => {
  const all = (p) => JSON.parse(get(p, { feed }).body);
  return { engine: all(`${E}/printers/1/status`), phone: all('/api/mobile/v1/printers').printers?.find((x) => x.name === 'H2D') ?? all('/api/mobile/v1/printers').find?.((x) => x.name === 'H2D'), queue: all(`${E}/queue/`).filter((q) => q.status === 'printing'), farm: all('/api/farm').queue.filter((q) => q.status === 'printing') };
};
test('a printer that is printing: its state, progress, layers and temperatures, and one row under way with its name', () => {
  const { get } = fresh(), x = where(get, feedOf({ state: 'RUNNING', progress: 42, remaining_time: 58, layer_num: 80, total_layers: 200, subtask_name: 'Real part', has_picture: true }));
  assert.equal(x.engine.progress, 42); assert.equal(x.engine.layer_num, 80); assert.equal(x.engine.temperatures.nozzle, 31); assert.equal(x.phone.progress, 42); assert.equal(x.phone.job, 'Real part');
  assert.deepEqual(x.queue.map((q) => [q.printer_id, q.library_file_name]), [[1, 'Real part']]); assert.deepEqual(x.farm.map((q) => [q.printer, q.name, q.progress]), [['H2D', 'Real part', 42]]);
});
test('a printer that finished says so on every page, and has no print under way', () => {
  const { get } = fresh(), x = where(get, feedOf({ state: 'FINISH', progress: 100, remaining_time: 0, layer_num: 200, total_layers: 200, subtask_name: null, has_picture: false, awaiting_plate_clear: true }));
  assert.equal(x.engine.state, 'FINISH'); assert.equal(x.engine.progress, 100); assert.equal(x.engine.awaiting_plate_clear, true); assert.ok(!x.engine.subtask_name); assert.equal(x.engine.cover_url, null);
  assert.equal(x.phone.state, 'finish'); assert.equal(x.phone.ready, false); assert.equal(x.phone.job, null); assert.deepEqual(x.queue, []); assert.deepEqual(x.farm, []);
});
test('an idle printer is idle, not busy with an example', () => {
  const { get } = fresh(), x = where(get, feedOf({ state: 'IDLE', progress: 0, remaining_time: 0, layer_num: 0, total_layers: 0, subtask_name: null }));
  assert.equal(x.engine.state, 'IDLE'); assert.equal(x.engine.progress, 0); assert.ok(!x.engine.subtask_name); assert.equal(x.phone.ready, true); assert.deepEqual(x.queue, []);
});
test('without the feed no printer is shown as connected, and the answers say so', () => {
  const { get } = fresh();
  for (const feed of [undefined, { ...feedOf({ state: 'RUNNING', progress: 42, subtask_name: 'Real part' }), at: T0 - 91_000 }]) {
    const r = get(`${E}/printers/1/status`, { feed }), d = JSON.parse(r.body);
    assert.equal(d.connected, false); assert.ok(!d.progress && !d.subtask_name && !d.temperatures?.nozzle); assert.equal(r.headers['x-ophq-live'], '0'); assert.equal(where(get, feed).phone.state, 'offline');
  }
  assert.equal(get(`${E}/printers/1/status`, { feed: feedOf({ state: 'IDLE' }) }).headers['x-ophq-live'], '1');
});
test('no invented print is ever on a printer', () => assert.ok(!/"Example: /.test(text)));
test('Find models follows the license choice, and says that these are examples', () => {
  const { get } = fresh(), ask = (l, p = 'creality') => JSON.parse(get(`/api/sources/search?platform=${p}&q=&licenses=${l}`).body);
  assert.ok(ask('sellable').items.length > 3 && ask('sellable').items.every((x) => x.sellable)); assert.ok(ask('personal').items.length > 2 && ask('personal').items.every((x) => !x.sellable));
  assert.equal(ask('any').items.length, ask('sellable').items.length + ask('personal').items.length); assert.match(ask('any').note, /doesn't search Creality Cloud/);
  assert.equal(JSON.parse(get('/api/sources/status').body).start, 'thingiverse');
  for (const p of ['printables', 'makerworld']) assert.deepEqual(ask('any', p).items, []); assert.match(JSON.parse(get('/api/sources/status').body).printables.search_page, /^https:\/\/www\.printables\.com\//);
});

test('finished prints come from the example history, and a tag can be put on and taken off', () => {
  const { get, send } = fresh(), read = () => JSON.parse(get('/api/reports/prints?days=365').body);
  const p = read().prints[0]; assert.ok(p.name && p.filaments[0].g >= 0 && read().colors.length);
  assert.equal(send('POST', '/api/farm/jobs/tags', { jobs: [p.id], add: ['Gift'] }).status, 200);
  assert.equal(read().tags.find((t) => t.tag === 'Gift').jobs, 1);
  send('POST', '/api/farm/jobs/tags', { jobs: [p.id], remove: ['gift'] }); assert.ok(!read().tags.some((t) => t.tag === 'Gift'));
});
test('what sells: units per tag, category and color, by day and by month', () => {
  const { get } = fresh(), ask = (u) => JSON.parse(get(`/api/reports/orders?${u}`).body), d = ask('days=30&by=tag'), y = ask('days=365&by=category');
  assert.equal(d.columns.length, 30); assert.ok(d.rows.length > 3 && d.rows.every((r) => r.cells.length === 30 && r.units > 0)); assert.equal(y.step, 'month');
  assert.equal(y.rows.reduce((n, r) => n + r.units, 0) + y.without, y.total); assert.ok(ask('days=90&by=color').rows.length > 2);
});
test('a waiting job leaves objects out, but never all of them', () => {
  const { get, send } = fresh(), q = JSON.parse(get(`${E}/queue/`).body).find((x) => x.status === 'pending');
  send('PATCH', `${E}/queue/${q.id}`, { skip_objects: [1, 2, 3] });
  const o = JSON.parse(get(`${E}/queue/${q.id}/objects`).body); assert.equal(o.objects.filter((x) => x.skipped).length, 2);
});
test('another SKU for a set of the example products', () => {
  const { get, send } = fresh(), list = JSON.parse(get('/api/skus').body); assert.ok(list.length > 2);
  assert.equal(send('POST', '/api/sku-aliases', { sku: 'GIFT', items: [{ sku: list[0].sku, qty: 2 }, { sku: list[1].sku }] }).status, 200);
  const [row] = JSON.parse(get('/api/sku-aliases').body); assert.equal(row.items[0].qty, 2); assert.equal(row.items[1].title, list[1].title);
  send('DELETE', `/api/sku-aliases/${row.id}`); assert.deepEqual(JSON.parse(get('/api/sku-aliases').body), []);
});
test('sensors and the machine answer', () => {
  const { get } = fresh(), E = '/apps/farm/api/engine/api/v1';
  assert.equal(JSON.parse(get(`${E}/ha-sensors/overview`).body).length, 2);
  assert.ok(JSON.parse(get(`${E}/system/live`).body).cpu.temperature_c > 40);
});
test('the stock at which a part counts as low can be changed', () => {
  const { get, send } = fresh(), read = () => JSON.parse(get('/api/inventory/parts').body), [p] = read();
  assert.ok(p); assert.equal(send('PATCH', `/api/inventory/parts/${p.id}`, { minimum_stock: 12 }).status, 200);
  assert.equal(read()[0].minimum_stock, 12);
});
test('a waiting job takes a note, and two of them a name', () => {
  const { get, send } = fresh(), list = () => JSON.parse(get(`${E}/queue/`).body), two = list().filter((q) => q.status === 'pending').slice(0, 2).map((q) => q.id);
  assert.equal(send('PATCH', `${E}/queue/${two[0]}`, { note: 'Order 7', max_retries: 2 }).status, 200);
  assert.equal(send('POST', `${E}/queue/batches`, { name: 'Restock', item_ids: two }).status, 200);
  assert.deepEqual(list().filter((q) => two.includes(q.id)).map((q) => q.batch_name), two.map(() => 'Restock'));
  assert.equal(list().find((q) => q.id === two[0]).note, 'Order 7');
  assert.equal(send('POST', `${E}/queue/batches`, { name: '', item_ids: two }).status >= 400, true);
});
test('a label is an example, and says so', () => { const { get } = fresh(); assert.match(get('/api/mobile/v1/labels/file?targets=spool:1&format=png_50x30').body, /Example label/); assert.equal(JSON.parse(get('/api/mobile/v1/labels/address').body).own, 'https://your-hub.example'); });
test('spools can be changed, archived, put back, added and deleted', () => {
  const { get, send } = fresh(), I = `${E}/inventory/spools`, list = (q = '') => JSON.parse(get(I + q).body), n = list().length, two = list().slice(0, 2).map((x) => x.id);
  assert.equal(send('POST', `${I}/bulk-update`, { ids: two, update: { cost_per_kg: 19.5, id: 7 } }).status, 200);
  assert.deepEqual(list().filter((x) => two.includes(x.id)).map((x) => x.cost_per_kg), [19.5, 19.5]);
  assert.equal(JSON.parse(send('PATCH', `${I}/${two[0]}`, { note: 'Top shelf' }).body).note, 'Top shelf');
  send('POST', `${I}/bulk-archive`, { ids: two }); assert.equal(list().length, n - 2); assert.equal(list('?include_archived=true').length, n);
  send('POST', `${I}/bulk-restore`, { ids: two }); assert.equal(list().length, n);
  assert.equal(JSON.parse(send('POST', I, { material: 'PLA', brand: 'Test' }).body).material, 'PLA');
  assert.equal(send('POST', `${I}/bulk`, { spool: { material: 'PETG' }, quantity: 3 }).status, 200); assert.equal(list().length, n + 4);
  send('POST', `${I}/bulk-delete`, { ids: two }); assert.equal(list().length, n + 2);
  assert.equal(send('POST', `${I}/bulk-delete`, { ids: [999999] }).status, 404);
  assert.equal(JSON.parse(send('PUT', `${E}/filament-matching/settings`, { material_groups: { 'PLA X': 'PLA' } }).body).material_groups['PLA X'], 'PLA');
});
test('a spool in a real printer stays there, whatever its place is set to', () => {
  const feed = feedOf({ state: 'IDLE' }); feed.state.spools = [{ printer: 1, ams_id: 0, tray_id: 1, material: 'PLA', color_name: 'Black', rgba: '000000FF', brand: 'Test' }];
  const { get, send } = fresh(), I = `${E}/inventory`, on = JSON.parse(get(`${I}/assignments`, { feed }).body)[0];
  assert.equal(JSON.parse(get(`${I}/spools`, { feed }).body).find((x) => x.id === on.spool_id).storage_location, null);
  assert.ok(JSON.parse(get(`${I}/locations`).body).length);
  assert.equal(kind(send('POST', `${I}/spools/bulk-update`, { ids: [on.spool_id], update: { storage_location: 'Shelf A' } })), 'printer');
  assert.equal(kind(send('DELETE', `${I}/assignments/1/0/1`)), 'printer');
  // The hub's own page and the phone app ask the hub.
  assert.deepEqual(JSON.parse(get('/api/mobile/v1/locations').body).locations.map((l) => l.name), JSON.parse(get(`${I}/locations`).body).filter((l) => l.parent_id == null).map((l) => l.name));
  for (const what of ['move', 'unassign']) assert.equal(kind(send('POST', `/api/mobile/v1/spools/${on.spool_id}/${what}`, {})), 'printer');
});
test('files take a note and tags, and the list shows them', () => {
  const { get, send } = fresh(), F = `${E}/library/files`, list = () => JSON.parse(get(F + '?include_root=false').body), [a, b] = list();
  assert.ok(list().length > 1); assert.deepEqual(JSON.parse(get(`${E}/library/folders`).body), []);
  assert.equal(JSON.parse(send('PUT', `${F}/${a.id}`, { notes: 'Hook side down', external_url: 'javascript:alert(1)' }).body).notes, 'Hook side down');
  assert.ok(!list()[0].external_url);
  const tag = JSON.parse(send('POST', `${E}/library/tags`, { name: 'Shop' }).body);
  assert.equal(JSON.parse(send('POST', `${E}/library/tags/bulk-assign`, { file_ids: [a.id, b.id], tag_ids: [tag.id], action: 'add' }).body).files_updated, 2);
  assert.deepEqual(list().slice(0, 2).map((f) => f.tags.map((t) => t.name)), [['Shop'], ['Shop']]);
  assert.equal(JSON.parse(get(`${E}/library/tags`).body).find((t) => t.name === 'Shop').file_count, 2);
  send('POST', `${E}/library/tags/bulk-assign`, { file_ids: [a.id], tag_ids: [tag.id], action: 'remove' }); assert.deepEqual(list()[0].tags, []);
});
test('the rule that archives used-up spools', () => {
  const { get, send } = fresh(), rule = () => { const s = JSON.parse(get('/api/farm/settings').body); return [s.spool_archive, s.spool_archive_g]; };
  assert.deepEqual(rule(), [false, 5]);
  assert.equal(send('PUT', '/api/farm/settings', { spool_archive: true, spool_archive_g: 12 }).status, 200); assert.deepEqual(rule(), [true, 12]);
});
test('a setting the demo does not keep is refused, not called saved', () => {
  const { get, send } = fresh(), no = (r) => [r.status, kind(r)];
  for (const b of [{ plate_checks: false }, { order_routing: 'manual' }, { quiet_start: '21:00' }, { spool_archive: true, stagger_minutes: 1 }]) assert.deepEqual(no(send('PUT', '/api/farm/settings', b)), [403, 'account'], JSON.stringify(b));
  for (const [m, p] of [['PUT', '/api/settings'], ['PATCH', `${E}/settings`], ['PUT', '/apps/farm/api/printer-circuits'], ['PUT', '/apps/farm/api/settings/logging'], ['POST', '/api/keys']]) assert.deepEqual(no(send(m, p, {})), [403, 'account'], p);
  assert.deepEqual(no(send('POST', '/api/actions/license-recheck')), [403, 'other']); // not a word about shops
  assert.equal(get(`${E}/esphome-devices/`).body, '[]');
  const s = JSON.parse(get('/api/updates/v1').body).status; const now = new Date(T0).toISOString(); assert.ok(s.checked_at < now && now < s.next_check, `${s.checked_at} ${now} ${s.next_check}`);
});

test('the steps before an order ships can be ticked off, renamed and cleared', () => {
  const { get, send } = fresh(), orders = () => JSON.parse(get('/api/orders').body), o = orders().find((x) => x.status === 'processing') || orders()[0];
  const [first] = JSON.parse(get('/api/order-steps').body);
  assert.equal(send('POST', `/api/orders/${o.id}/steps/${first.id}`, { done: true }).status, 200);
  assert.equal(orders().find((x) => x.id === o.id).steps.find((x) => x.id === first.id).done, true);
  send('PUT', `/api/orders/${o.id}/problem`, { text: 'A crack' }); assert.equal(orders().find((x) => x.id === o.id).problem, 'A crack');
  assert.deepEqual(JSON.parse(send('PUT', '/api/order-steps', { steps: [{ id: first.id, name: 'Look' }] }).body), [{ id: first.id, name: 'Look' }]);
});

test('finished stock is counted per product, and missing pieces are on their way', () => {
  const { get, send } = fresh(), of = JSON.parse(get('/api/models').body), list = of.items || of.models || of;
  const p = list.map((m) => JSON.parse(get(`/api/models/${m.id}`)?.body || '{}').product).find(Boolean), K = `/api/products/${p.id}/shelf`;
  const row = JSON.parse(get(K).body).rows[0];
  assert.equal(row.count, 2);
  send('PUT', K, { rows: [{ variant_id: row.variant_id, minimum: 5 }] });
  const now = JSON.parse(get(K).body).rows[0]; assert.deepEqual([now.count, now.minimum, now.coming], [2, 5, 3]);
});

test('devices and a printer\'s settings have an answer for everything they ask', () => {
  const { get } = fresh(), of = (u) => JSON.parse(get(u).body);
  assert.equal(of('/api/mobile/v1/desktop/computers').computers.length, 1); assert.deepEqual(of('/api/mobile/v1/desktop/codes').codes, []);
  assert.match(of('/api/mobile/v1/desktop/signin/x').detail, /demo/);
  assert.deepEqual(of('/api/mobile/v1/devices'), { choices: ['view', 'act', 'all'], devices: [] });
  assert.ok(of(`${E}/printers/1/auto-clear`).choices.length); assert.deepEqual(of(`${E}/printers/2/auto-clear`).choices, []);
  assert.ok(of('/apps/farm/api/filaments/slots?printer=1').filaments.length > 3);
});
