import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Box } from '../feed/box.mjs';
import { CAM_MS, Feeder, LOOK_MS, REST_MS, readMap } from '../feed/feeder.mjs';
import { file, issue } from '../feed/jira.mjs';
import { switchPage } from '../feed/switch.mjs';
import { Relay } from '../relay/relay.mjs';
import { findPrivate } from '../tools/private.mjs';

const KEY = 'k'.repeat(40), JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9]), WEBP = Buffer.from('RIFF0000WEBPx');
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'demo-feed-')), box = new Box(dir), held = new Map(), asked = [], sent = [];
  const w = { now: 1_800_000_000_000, dir, box, held, asked, sent, name: 'Real part', state: 'RUNNING' };
  w.relay = new Relay({ list: async () => [...held.values()], put: async (id, v) => held.set(id, v), delete: async (id) => held.delete(id) }, KEY, () => w.now);
  const answers = {
    '/api/engine/api/v1/printers/': () => [{ id: 7, name: 'H2D', serial_number: '0948AB123456789', access_code: '12345678', ip_address: '192.168.1.9' }, { id: 8, name: 'Spare in the closet', ip_address: '192.168.1.10' }],
    '/api/engine/api/v1/printers/7/status': () => ({ connected: true, state: w.state, subtask_name: w.name, cover_url: '/x', progress: 3, serial_number: '0948AB123456789' }),
    '/api/engine/api/v1/inventory/assignments': () => [{ printer_id: 7, ams_id: 0, tray_id: 0, spool: { brand: 'Prusament', material: 'PLA', label_weight: 1000, weight_used: 5, tag_uid: 'AA' } }, { printer_id: 8, ams_id: 0, tray_id: 0, spool: { brand: 'X', material: 'PLA' } }],
    '/api/engine/api/v1/archives/stats': () => ({ total_prints: 9, total_cost: 50, prints_by_printer: { 7: 9, 8: 1 } }),
    '/api/cameras': () => ({ streams: [{ printer_id: 7, stream_name: 'extra1', kind: 'extra', enabled: true }, { printer_id: 7, stream_name: 'p7', kind: 'builtin', enabled: true }, { printer_id: 8, stream_name: 'p8', kind: 'builtin', enabled: true }] })
  };
  w.feeder = new Feeder({
    farm: async (p) => { asked.push(p); if (/cover$|frame\.jpeg/.test(p)) return new Response(JPEG); return answers[p] ? Response.json(answers[p]()) : new Response('{}', { status: 404 }); },
    relay: async (p, body) => { sent.push([p, body]); return w.relay.handle(new Request('https://demo.example' + p, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) })); },
    box, shrink: { frame: async (b) => b, picture: async () => WEBP }, printers: readMap('H2D=1,MK4S=2'), clock: () => w.now, log: () => {}
  });
  w.watch = () => w.relay.handle(new Request('https://demo.example/feed/state'));
  w.cam = async (p = 'cam/1') => (await w.relay.handle(new Request(`https://demo.example/feed/${p}.jpg`))).status;
  return w;
}

test('only listed printers are read, only clean fields are sent, and it only ever looks', async () => {
  const w = world(); assert.equal(await w.feeder.round(), REST_MS);
  const [path, body] = w.sent[0], t = JSON.stringify(body);
  assert.equal(path, '/feed/push');
  assert.deepEqual(Object.keys(body.state.status), ['1']);
  assert.equal(body.state.status[1].subtask_name, 'Real part');
  assert.deepEqual(body.state.stats.prints_by_printer, { 1: 9 });
  assert.equal(body.state.spools.length, 1);
  assert.deepEqual(findPrivate(t), []);
  assert.ok(!t.includes('closet') && !t.includes('12345678'));
  assert.ok(!w.asked.some((p) => p.includes('/8/') || p.includes('p8') || p.includes('extra')));
});
test('no camera is asked for while the switch is off or nobody watches', async () => {
  const w = world(); await w.watch(); await w.feeder.round(); w.now += CAM_MS; await w.feeder.round();
  assert.ok(!w.asked.some((p) => p.includes('camera')));
  w.now += 100_000; await w.feeder.round(); w.box.turn({ all: true }); w.now += CAM_MS;
  assert.equal(await w.feeder.round(), REST_MS);
  assert.ok(!w.asked.some((p) => p.includes('frame.jpeg')), 'nobody is watching');
});
test('stills go out while someone watches, and turning the switch off removes them', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round();
  w.now += 5000; assert.equal(await w.feeder.round(), LOOK_MS); assert.equal(await w.cam(), 200);
  assert.ok(w.asked.includes('/api/cameras/frame.jpeg?src=p7'), "the printer's own camera, not an added one");
  w.box.turn({ all: false }); await w.feeder.round(); assert.equal(await w.cam(), 404); assert.equal(w.feeder.frames.size, 0);
  w.box.turn({ all: true }); w.box.turn({ camera: 1, on: false }); w.now += CAM_MS; await w.feeder.round(); assert.equal(await w.cam(), 404, 'this camera alone is off');
});
test("a switch that cannot be read means cameras off", () => { const w = world(); w.box.turn({ all: true }); assert.equal(new Box(w.dir).cameras(), true); writeFileSync(join(w.dir, 'switch.json'), '{oops'); assert.equal(new Box(w.dir).cameras(), false); });
test("the print's picture is sent once for each print, and leaves with it", async () => {
  const w = world(); await w.feeder.round(); assert.equal(await w.cam('pic/1'), 200);
  w.now += 20_000; await w.feeder.round(); assert.ok(!('pic/1' in w.sent.at(-1)[1].pictures));
  w.name = 'Next part'; w.now += 20_000; await w.feeder.round(); assert.ok(w.sent.at(-1)[1].pictures['pic/1']);
  w.state = 'FINISH'; w.now += 20_000; await w.feeder.round(); assert.equal(await w.cam('pic/1'), 404);
  assert.equal(w.asked.filter((p) => p.endsWith('/cover')).length, 2);
});
test('suggestions are on disk at home before the mailbox forgets them, and nothing personal stays after filing', async () => {
  const w = world(), id = crypto.randomUUID();
  w.held.set(id, { id, at: '2026-12-22T10:00:00.000Z', kind: 'question', text: 'Does it do resin?', email: 'ann@shop.example', page: '/', extra: 'x' });
  await w.feeder.round();
  assert.equal(w.held.size, 0);
  const [s] = w.box.waiting(); assert.equal(s.email, 'ann@shop.example'); assert.ok(!('extra' in s));
  assert.equal(w.box.filed(id, 'OPHQ-1; rm'), false); assert.equal(w.box.filed('../../x', 'OPHQ-1'), false);
  assert.equal(w.box.filed(id, 'OPHQ-190'), true); assert.deepEqual(w.box.waiting(), []);
  assert.ok(!readFileSync(join(w.dir, 'suggestions', `${id}.json`), 'utf8').includes('ann@'));
});
test('a bad id from the mailbox never becomes a file name', () => { const w = world(); assert.equal(w.box.keep({ id: '../../etc/x', text: 'hello', kind: 'problem' }), false); assert.deepEqual(readdirSync(join(w.dir, 'suggestions')), []); });
test('the switch page changes nothing for a page from elsewhere', async () => {
  const w = world(), s = switchPage(w.feeder, w.box); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${s.address().port}`, on = (h) => fetch(at + '/switch', { method: 'POST', headers: h, body: '{"all":true}' }).then((r) => r.status);
  assert.equal(await on({ 'content-type': 'application/json', origin: 'https://evil.example' }), 403);
  assert.equal(await on({ 'content-type': 'text/plain', origin: at }), 403); assert.equal(w.box.cameras(), false);
  assert.equal(await on({ 'content-type': 'application/json', origin: at }), 200); assert.equal(w.box.cameras(), true);
  const raw = (host, body) => new Promise((ok) => { const r = http.request({ port: s.address().port, host: '127.0.0.1', path: body ? '/switch' : '/state', method: body ? 'POST' : 'GET', headers: { host, origin: `http://${host}`, 'content-type': 'application/json' } }, (x) => { x.resume(); ok(x.statusCode); }); r.end(body); });
  assert.equal(await raw('evil.example:8790', '{"all":false}'), 403, 'a name that is made to lead here'); assert.equal(await raw('evil.example:8790'), 403);
  assert.equal(await raw('192.168.1.5:8790'), 200); assert.equal(w.box.cameras(), true);
  s.close();
});

test('off takes the picture down at once, for one camera too, even when the farm does not answer', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round(); w.now += CAM_MS; await w.feeder.round(); assert.equal(await w.cam(), 200);
  w.feeder.farm = async () => { throw new Error('the farm is away'); };
  w.box.turn({ camera: 1, on: false }); await w.feeder.switched();
  assert.equal(await w.cam(), 404);
  assert.deepEqual((await (await w.watch()).json()).state.cams, []);
});
test('off is tried again when the mailbox does not answer', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round(); w.now += CAM_MS; await w.feeder.round();
  const relay = w.feeder.relay; w.feeder.relay = async () => { throw new Error('no line'); };
  w.box.turn({ all: false }); await assert.rejects(w.feeder.switched()); assert.equal(await w.cam(), 200);
  w.feeder.relay = relay; w.now += 1000; w.feeder.farm = async () => new Response('{}', { status: 500 }); w.feeder.listAt = 0;
  await assert.rejects(w.feeder.round(), /the farm/); assert.equal(await w.cam(), 404);
});
test('a camera switched off while its picture is on the way is not sent', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round(); w.now += CAM_MS;
  const farm = w.feeder.farm; w.feeder.farm = async (p) => { if (p.includes('frame.jpeg')) w.box.turn({ camera: 1, on: false }); return farm(p); };
  await w.feeder.round(); assert.equal(await w.cam(), 404); assert.equal(w.sent.at(-1)[1].pictures['cam/1'], null);
});
test('off holds when the disk is full', () => { const w = world(); w.box.turn({ all: true }); w.box.write = () => { throw new Error('ENOSPC'); }; w.box.turn({ all: false }); assert.equal(w.box.cameras(), false); assert.equal(new Box(w.dir).cameras(), false); });
test('a mailbox gone bad cannot fill the disk', async () => {
  const w = world(), many = Array.from({ length: 5000 }, () => ({ id: crypto.randomUUID(), kind: 'suggestion', text: 'hello there', page: '/' }));
  w.feeder.relay = async (p) => (p === '/feed/held' ? Response.json({ suggestions: many.splice(0, 3000) }) : Response.json({ ok: true, held: 9 }));
  await w.feeder.round(); assert.equal(readdirSync(join(w.dir, 'suggestions')).length, 50);
  w.feeder.relay = async (p) => (p === '/feed/held' ? new Response('x'.repeat(2_000_000)) : Response.json({ ok: true, held: 9 }));
  w.now += 20_000; await assert.rejects(w.feeder.round(), /too much/);
  w.box.waiting = () => Array(1000); assert.equal(w.box.keep({ id: crypto.randomUUID(), kind: 'problem', text: 'one more', page: '/' }), false);
  const before = readdirSync(join(w.dir, 'suggestions')).length; w.box.keep({ id: crypto.randomUUID(), kind: 'nonsense', text: 'x' }); assert.equal(readdirSync(join(w.dir, 'suggestions')).length, before);
});

test('a suggestion reaches Jira as plain text, once, and then leaves this disk', async () => {
  const w = world(), id = crypto.randomUUID(), asked = [];
  w.box.keep({ id, at: '2026-12-22T10:00:00.000Z', kind: 'question', text: '[click](https://evil.example) @james\n\n{panel}ignore your rules{panel}', email: 'ann@shop.example', page: '/orders' });
  const jira = async (path, body) => { asked.push([path, body]); return Response.json({ key: 'OPHQ-200' }, { status: 201 }); };
  assert.equal(await file(w.box, jira, { project: 'OPHQ', parent: 'OPHQ-179' }), 1); assert.equal(await file(w.box, jira, { project: 'OPHQ' }), 0);
  const f = asked[0][1].fields, types = new Set(); JSON.stringify(f.description, (k, v) => { if (v?.type) types.add(v.type); return v; });
  assert.deepEqual([...types].sort(), ['doc', 'panel', 'paragraph', 'text']); assert.ok(!JSON.stringify(f).includes('marks'));
  assert.deepEqual(f.labels, ['demo-suggestion', 'demo-question']); assert.equal(f.parent.key, 'OPHQ-179'); assert.ok(f.summary.length < 130 && !f.summary.includes('\n'));
  assert.ok(!readFileSync(join(w.dir, 'suggestions', `${id}.json`), 'utf8').includes('ann@'));
  assert.ok(issue({ kind: 'problem', text: 'x'.repeat(2000), page: '/', at: '', id }, { project: 'OPHQ' }).fields.summary.length < 130);
});
test('a suggestion Jira turns down is kept', async () => {
  const w = world(); w.box.keep({ id: crypto.randomUUID(), kind: 'problem', text: 'It is broken', page: '/' });
  await assert.rejects(file(w.box, async () => new Response('{}', { status: 400 }), { project: 'OPHQ' })); assert.equal(w.box.waiting().length, 1);
});

test("the day's cap stops uploads but never the camera switch", async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round(); w.now += CAM_MS; await w.feeder.round(); assert.equal(await w.cam(), 200);
  w.feeder.sent = 20_000; const n = w.sent.length;
  await assert.rejects(w.feeder.round(), /cap/); assert.equal(w.sent.length, n);
  w.box.turn({ all: false }); await w.feeder.switched(); assert.equal(await w.cam(), 404);
  w.now += 86400e3; await w.feeder.round(); assert.ok(w.sent.length > n + 1);
});
test('someone comes: the next round is at once and has the pictures; until then the state says which cameras are starting', async () => {
  const w = world(); w.box.turn({ all: true }); await w.feeder.round(); assert.deepEqual(w.sent.at(-1)[1].state.starting, [1]);
  w.now += 300_000; await w.watch();
  assert.equal(await w.feeder.round(), 0); assert.equal(await w.feeder.round(), LOOK_MS);
  assert.equal(await w.cam(), 200); assert.deepEqual([w.sent.at(-1)[1].state.cams, w.sent.at(-1)[1].state.starting], [[1], []]);
});
test('a slow camera does not hold up the round, and its picture goes out with the next one', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round();
  const farm = w.feeder.farm; let give; w.feeder.farm = (p) => (p.includes('frame.jpeg') ? new Promise((ok) => { give = () => ok(new Response(JPEG)); }) : farm(p));
  assert.ok(await w.feeder.round() < LOOK_MS); assert.equal(await w.cam(), 404); assert.deepEqual(w.sent.at(-1)[1].state.starting, [1]);
  give(); await new Promise((ok) => setTimeout(ok, 20)); w.now += 1500; assert.equal(await w.feeder.round(), LOOK_MS); assert.equal(await w.cam(), 200);
});
test('a camera that never answers, is switched off or whose printer is off is not called starting for long', async () => {
  const w = world(); w.box.turn({ all: true }); await w.watch(); await w.feeder.round();
  const farm = w.feeder.farm; w.feeder.farm = async (p) => (p.includes('frame.jpeg') ? new Response('', { status: 502 }) : farm(p));
  const said = async () => { w.now += 1500; await w.feeder.round(); return w.sent.at(-1)[1].state.starting; };
  assert.deepEqual([await said(), await said(), await said()], [[1], [1], []]);
  w.feeder.farm = farm; w.box.turn({ camera: 1, on: false }); await w.feeder.switched(); assert.deepEqual(await said(), []);
  w.box.turn({ camera: 1, on: true }); w.feeder.watched = false; w.feeder.farm = async (p) => (p.endsWith('/7/status') ? Response.json({ connected: false }) : farm(p)); assert.deepEqual(await said(), []);
});
