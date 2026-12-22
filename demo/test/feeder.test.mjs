import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Box } from '../feed/box.mjs';
import { CAM_MS, Feeder, LOOK_MS, REST_MS, readMap } from '../feed/feeder.mjs';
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
  w.now += 100_000; await w.feeder.round(); w.box.turn(true, []); w.now += CAM_MS;
  assert.equal(await w.feeder.round(), REST_MS);
  assert.ok(!w.asked.some((p) => p.includes('frame.jpeg')), 'nobody is watching');
});
test('stills go out while someone watches, and turning the switch off removes them', async () => {
  const w = world(); w.box.turn(true, []); await w.watch(); await w.feeder.round();
  w.now += 5000; assert.equal(await w.feeder.round(), LOOK_MS); assert.equal(await w.cam(), 200);
  assert.ok(w.asked.includes('/api/cameras/frame.jpeg?src=p7'), "the printer's own camera, not an added one");
  w.box.turn(false, []); await w.feeder.round(); assert.equal(await w.cam(), 404); assert.equal(w.feeder.frames.size, 0);
  w.box.turn(true, [1]); w.now += CAM_MS; await w.feeder.round(); assert.equal(await w.cam(), 404, 'this camera alone is off');
});
test("a switch that cannot be read means cameras off", () => { const w = world(); w.box.turn(true, []); writeFileSync(join(w.dir, 'switch.json'), '{oops'); assert.equal(w.box.cameras(), false); });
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
  const at = `http://127.0.0.1:${s.address().port}`, on = (h) => fetch(at + '/switch', { method: 'POST', headers: h, body: '{"cameras":true,"off":[]}' }).then((r) => r.status);
  assert.equal(await on({ 'content-type': 'application/json', origin: 'https://evil.example' }), 403);
  assert.equal(await on({ 'content-type': 'text/plain', origin: at }), 403); assert.equal(w.box.cameras(), false);
  assert.equal(await on({ 'content-type': 'application/json', origin: at }), 200); assert.equal(w.box.cameras(), true);
  s.close();
});
