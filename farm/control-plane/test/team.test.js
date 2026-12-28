import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oddNumber, mustLookUp, foundElsewhere, printerIdFromPath as printerIn } from '../src/team.js';
import {
  teamMode, parseAccessMap, accessFor, inTeam, allows, onlyPrinter, printerIdFromPath, engineReads,
  checkEngineRequest, filterEngineAnswer, filterPrinters, answerHidden, isAll
} from '../src/team.js';

const MAP = parseAccessMap({
  version: 1,
  people: { 'Ana@Shop.test': 'all', 'ben@shop.test': [2, '3'], 'cy@shop.test': [5], 'dee@shop.test': [] },
  owners: ['Owner@Shop.test']
}).map;

test('team mode follows OPHQ_TEAM_MODE', () => {
  delete process.env.OPHQ_TEAM_MODE; assert.equal(teamMode(), false);
  process.env.OPHQ_TEAM_MODE = '1'; assert.equal(teamMode(), true);
  process.env.OPHQ_TEAM_MODE = '0'; assert.equal(teamMode(), false);
  delete process.env.OPHQ_TEAM_MODE;
});

test('the pushed list is checked and normalized', () => {
  assert.deepEqual(MAP.people['ana@shop.test'], 'all');
  assert.deepEqual(MAP.people['ben@shop.test'], [2, 3]);
  assert.deepEqual(MAP.owners, ['owner@shop.test']);
  assert.match(parseAccessMap({ version: 2, people: {} }).error, /version/);
  assert.match(parseAccessMap({ version: 1, people: [] }).error, /people/);
  assert.match(parseAccessMap({ version: 1, people: { nope: 'all' } }).error, /email/);
  assert.match(parseAccessMap({ version: 1, people: { 'a@b.c': 'some' } }).error, /all/);
  assert.match(parseAccessMap({ version: 1, people: { 'a@b.c': [0] } }).error, /printer id/);
  assert.match(parseAccessMap({ version: 1, people: { 'a@b.c': ['x'] } }).error, /printer id/);
  assert.match(parseAccessMap(null).error, /object/);
});

test('owners get every printer; missing people get none', () => {
  assert.ok(isAll(accessFor(MAP, 'x@y.z', true)));
  assert.ok(isAll(accessFor(MAP, 'OWNER@shop.test', false)));
  assert.ok(isAll(accessFor(MAP, 'ana@shop.test', false)));
  assert.deepEqual([...accessFor(MAP, 'BEN@shop.test', false)], [2, 3]);
  assert.equal(accessFor(MAP, 'stranger@shop.test', false).size, 0);
  assert.equal(accessFor(null, 'ben@shop.test', false).size, 0);
  assert.ok(inTeam(MAP, 'dee@shop.test'));
  assert.ok(inTeam(MAP, 'owner@shop.test'));
  assert.ok(!inTeam(MAP, 'stranger@shop.test'));
});

test('allows and the one-printer case', () => {
  const ben = accessFor(MAP, 'ben@shop.test', false);
  assert.ok(allows(ben, 2)); assert.ok(allows(ben, '3')); assert.ok(!allows(ben, 4)); assert.ok(!allows(ben, 'x'));
  assert.equal(onlyPrinter(ben), null);
  assert.equal(onlyPrinter(accessFor(MAP, 'cy@shop.test', false)), 5);
  assert.equal(printerIdFromPath('/api/v1/printers/12/status?x=1'), 12);
  assert.equal(printerIdFromPath('/api/v1/printers/'), null);
});

test('engine requests: paths, queries, bodies', () => {
  const ben = accessFor(MAP, 'ben@shop.test', false);
  const ok = (r) => assert.equal(r.ok, true, JSON.stringify(r));
  const no = (r, status) => { assert.equal(r.ok, false); assert.equal(r.status, status); };
  ok(checkEngineRequest('all', { method: 'DELETE', path: '/api/v1/printers/9', owner: true }));
  ok(checkEngineRequest(ben, { method: 'GET', path: '/api/v1/printers/' }));
  no(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/printers/', body: {} }), 403);
  ok(checkEngineRequest(ben, { method: 'GET', path: '/api/v1/printers/2/status' }));
  no(checkEngineRequest(ben, { method: 'GET', path: '/api/v1/printers/4/status' }), 404);
  no(checkEngineRequest(ben, { method: 'PATCH', path: '/api/v1/printers/2' }), 403);
  no(checkEngineRequest(ben, { method: 'DELETE', path: '/api/v1/printers/2/' }), 403);
  ok(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/printers/2/control/pause', body: {} }));
  no(checkEngineRequest(ben, { method: 'GET', path: '/api/v1/archives/', search: 'printer_id=4' }), 404);
  ok(checkEngineRequest(ben, { method: 'GET', path: '/api/v1/archives/', search: 'printer_id=3' }));
  no(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/queue/', body: { file_id: 1, printer_id: 9 } }), 404);
  no(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/queue/5/assign', body: '{"nested":{"printer_ids":[2,7]}}' }), 404);
  no(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/library/files/add-to-queue', body: { file_ids: [1] } }), 400);
  const cy = accessFor(MAP, 'cy@shop.test', false);
  const r = checkEngineRequest(cy, { method: 'POST', path: '/api/v1/library/files/add-to-queue', body: { file_ids: [1] } });
  assert.equal(r.ok, true); assert.equal(r.body.printer_id, 5);
  const mp = Buffer.from('--b\r\nContent-Disposition: form-data; name="printer_id"\r\n\r\n7\r\n--b--');
  no(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/library/files', body: mp, isMultipart: true }), 404);
  ok(checkEngineRequest(ben, { method: 'POST', path: '/api/v1/library/files', body: Buffer.from('x'), isMultipart: true }));
});

test('only an owner adds, changes or removes a printer, even for someone with every printer', () => {
  const all = (method, path) => checkEngineRequest('all', { method, path: engineReads(path), body: {} });
  for (const [method, path] of [['POST', '/api/v1/printers/'], ['POST', '/api/v1/printers'], ['PATCH', '/api/v1/printers/1'], ['PUT', '/api/v1/printers/1/'],
    ['DELETE', '/api/v1/printers/1?delete_archives=false'], ['PATCH', '/api/v1/printers/%31'], ['PATCH', '/api/v1/printers%2F1'], ['PATCH', '/api/v1//printers/1'],
    ['PATCH', '/api/v1/queue/../printers/1'], ['PATCH', '/api/v1/queue/%2e%2e/printers/1'], ['PATCH', '/api/v1/printers/%2B1'], ['POST', '/api/v1/settings/restore'], ['POST', '/api/v1/settings/reset'],
    ['POST', '/api/v1/ejection-profiles'], ['PATCH', '/api/v1/ejection-profiles/2'], ['POST', '/api/v1/printers/1/camera/plate-detection/calibrate'], ['DELETE', '/api/v1/printers/1/camera/plate-detection/references/0']]) {
    assert.equal(all(method, path).status, 403, `${method} ${path}`);
    assert.equal(checkEngineRequest('all', { method, path: engineReads(path), body: {}, owner: true }).ok, true, `an owner: ${method} ${path}`);
  }
  for (const [method, path] of [['GET', '/api/v1/printers/'], ['GET', '/api/v1/printers/1'], ['POST', '/api/v1/printers/1/print/pause'], ['POST', '/api/v1/printers/1/eject'], ['GET', '/api/v1/ejection-profiles'], ['POST', '/api/v1/printers/1/temperature/bed?target=60'],
    ['POST', '/api/v1/queue/'], ['PATCH', '/api/v1/queue/4'], ['POST', '/api/v1/library/files/7/slice'], ['PATCH', '/api/v1/settings'], ['POST', '/api/v1/projects/']]) {
    assert.equal(all(method, path).ok, true, `${method} ${path}`);
  }
  assert.equal(engineReads('/api/v1/%ff'), null);
});

test('a printer named in escapes is still that printer', () => {
  const ben = accessFor(MAP, 'ben@shop.test', false);
  for (const p of ['/api/v1/printers/%34/status', '/api/v1/printers/2/../4/status', '/api/v1/printers%2F4/status']) {
    assert.equal(checkEngineRequest(ben, { method: 'GET', path: engineReads(p) }).status, 404, p);
  }
  assert.equal(checkEngineRequest(ben, { method: 'GET', path: engineReads('/api/v1/printers/%32/status') }).ok, true);
});

test('engine answers are filtered', () => {
  const ben = accessFor(MAP, 'ben@shop.test', false);
  assert.deepEqual(filterEngineAnswer(ben, '/api/v1/printers/', [{ id: 1 }, { id: 2 }, { id: 3 }]).map((p) => p.id), [2, 3]);
  assert.deepEqual(filterEngineAnswer(ben, '/api/v1/printers', { printers: [{ id: 4 }, { id: 3 }] }).printers, [{ id: 3 }]);
  const q = filterEngineAnswer(ben, '/api/v1/queue/', [{ id: 1, printer_id: 2 }, { id: 2, printer_id: 9 }, { id: 3, printer_id: null }]);
  assert.deepEqual(q.map((x) => x.id), [1, 3]);
  const nested = filterEngineAnswer(ben, '/api/v1/archives/', { items: [{ printer_id: 9 }, { printer_id: 3 }], total: 2 });
  assert.deepEqual(nested.items, [{ printer_id: 3 }]);
  assert.deepEqual(Object.keys(filterEngineAnswer(ben, '/api/v1/printers/statuses', { 2: {}, 9: {} })), ['2']);
  assert.ok(answerHidden(ben, { id: 1, printer_id: 9 }));
  assert.ok(!answerHidden(ben, { id: 1, printer_id: 2 }));
  assert.ok(!answerHidden('all', { printer_id: 9 }));
  assert.deepEqual(filterPrinters(ben, [{ id: 2 }, { id: 8 }]), [{ id: 2 }]);
  assert.equal(filterEngineAnswer('all', '/api/v1/queue/', 'x'), 'x');
});

test('an address that names a job, not its printer, is looked up first', () => {
  assert.deepEqual(mustLookUp('PATCH', '/ha-sensors/5', {}), { ask: [{ path: '/api/v1/ha-sensors/5' }] });
  for (const p of ['/printers/12/status', '/queue/printer/12/resume', '/maintenance/printers/12/log', '/firmware/updates/12/upload', '/smart-plugs/by-printer/12',
    '/ams-history/12/0', '/spoolman/sync/12', '/inventory/assignments/12/0/1', '/webhook/printer/12/stop', '/printer-groups/3/printers/12']) assert.equal(printerIn('/api/v1' + p), 12, p);
  assert.equal(printerIn('/api/v1/queue/12'), null);
  assert.ok(oddNumber('/api/v1/printers/+12/x') && oddNumber('/a/1_2') && oddNumber('/a/12.0/x') && !oddNumber('/api/v1/printers/12/files/2024-01.png'));
  const asked = (m, p, body) => mustLookUp(m, '/api/v1' + p, body);
  assert.deepEqual(asked('POST', '/queue/5/stop'), { ask: [{ path: '/api/v1/queue/5' }] });
  assert.equal(asked('GET', '/queue/5'), null, 'the answer itself is checked');
  assert.deepEqual(asked('GET', '/archives/5/thumbnail'), { ask: [{ path: '/api/v1/archives/5' }] });
  assert.deepEqual(asked('PATCH', '/queue/bulk', Buffer.from('{"item_ids":[5,"6"]}')).ask.map((x) => x.id), [5, 6]);
  assert.ok(asked('PATCH', '/queue/bulk', '{').refuse && asked('POST', '/queue/history/clear').refuse);
  assert.equal(asked('POST', '/queue/', { printer_id: 1 }), null);
  const mine = new Set([2]);
  assert.ok(foundElsewhere(mine, { id: 5, printer_id: 1 }) && !foundElsewhere(mine, { id: 5, printer_id: 2 }) && !foundElsewhere(mine, { id: 5, printer_id: null }));
  assert.ok(foundElsewhere(mine, [{ id: 5, printer_id: 1 }], { id: 5 }) && !foundElsewhere(mine, [{ id: 5, printer_id: 1 }], { id: 6 }) && !foundElsewhere('all', [{ id: 5, printer_id: 1 }], { id: 5 }));
});
