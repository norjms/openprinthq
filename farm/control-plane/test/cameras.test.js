// Named printer cameras: sources, names, redaction, and the go2rtc sync.
import test from 'node:test';
import assert from 'node:assert/strict';

const c = await import('../src/cameras.js');

test('a Bambu Lab printer with RTSP gets its RTSPS feed; the A1 and P1 do not', () => {
  const h2d = { connection_type: 'bambu', ip_address: '192.0.2.10', access_code: 'ab12/cd', model: 'O1D' };
  assert.equal(c.builtinSource(h2d), 'rtsps://bblp:ab12%2Fcd@192.0.2.10:322/streaming/live/1');
  assert.equal(c.builtinSource({ ...h2d, model: 'N2S' }), null, 'A1 mini: chamber-image protocol, not a stream');
  assert.equal(c.builtinSource({ ...h2d, access_code: null }), null);
  assert.equal(c.builtinSource({ ...h2d, ip_address: '' }), null);
});

test('a Klipper printer uses the webcam Moonraker reports, else the usual path', () => {
  const k = { connection_type: 'klipper', ip_address: '192.0.2.20' };
  assert.equal(c.builtinSource(k, [{ enabled: true, stream_url: '/webcam2/?action=stream' }]),
    'http://192.0.2.20/webcam2/?action=stream');
  assert.equal(c.builtinSource(k, [{ enabled: false, stream_url: '/off' }, { stream_url: 'http://198.51.100.5:8080/s' }]),
    'http://198.51.100.5:8080/s');
  assert.equal(c.builtinSource(k, null), 'http://192.0.2.20/webcam/?action=stream');
  assert.equal(c.builtinSource({ connection_type: 'klipper', ip_address: '2001:db8::5' }), 'http://[2001:db8::5]/webcam/?action=stream');
});

test('OctoPrint has its webcam; PrusaLink and unknown printers have no built-in source', () => {
  assert.equal(c.builtinSource({ connection_type: 'octoprint', ip_address: '192.0.2.30' }), 'http://192.0.2.30/webcam/?action=stream');
  assert.equal(c.builtinSource({ connection_type: 'prusalink', ip_address: '192.0.2.31' }), null);
});

test("the engine's own external camera is used only when switched on and a stream URL", () => {
  assert.equal(c.engineCameraSource({ external_camera_enabled: true, external_camera_url: 'rtsp://192.0.2.40/live' }), 'rtsp://192.0.2.40/live');
  assert.equal(c.engineCameraSource({ external_camera_enabled: false, external_camera_url: 'rtsp://192.0.2.40/live' }), null);
  assert.equal(c.engineCameraSource({ external_camera_enabled: true, external_camera_url: 'file:///etc/passwd' }), null);
});

test('listings never show a password', () => {
  assert.equal(c.redact('rtsps://bblp:secret@192.0.2.10:322/streaming/live/1'), 'rtsps://192.0.2.10:322/streaming/live/1');
  assert.equal(c.redact('http://192.0.2.51/mjpeg'), 'http://192.0.2.51/mjpeg');
  assert.equal(c.redact('rtsp://cam:a@b/c#d@192.0.2.10/s'), 'rtsp://192.0.2.10/s', 'a plain password');
  assert.equal(c.redact('http://streamer:1984/s?src=rtsp://u:a/b@192.0.2.5/s'), 'http://streamer:1984', 'one inside the path');
  const api = c.forApi([{ printer_id: 1, camera_name: 'x', stream_name: 'p1', _source: 'rtsp://u:p@h/' }]);
  assert.equal('_source' in api[0], false);
});

test('stream names: per printer in single-tenant mode, per account otherwise', () => {
  delete process.env.OPHQ_ENGINE_URL;
  assert.equal(c.builtinStreamName(7, 3), 'u7_p3');
  assert.equal(c.extraStreamName(7, 3, 12), 'u7_p3_c12');
  assert.equal(c.scopeFor({ subdomain: 'acme' }), 't:acme');
  assert.equal(c.scopeFor(null), null);
  process.env.OPHQ_ENGINE_URL = 'http://openprinthq-engine:8000';
  assert.equal(c.builtinStreamName(7, 3), 'p3');
  assert.equal(c.engineCameraStreamName(7, 3), 'p3_ext');
  assert.equal(c.extraStreamName(9, 3, 12), 'p3_c12', 'every account sees the same streams');
  assert.equal(c.scopeFor(null), 'single');
  delete process.env.OPHQ_ENGINE_URL;
});

test('a chamber camera comes first within its printer', () => {
  const list = c.forApi([
    { printer_id: 2, camera_name: 'Printer camera', id: null },
    { printer_id: 1, camera_name: 'Top', id: 5 },
    { printer_id: 1, camera_name: 'Chamber', id: 9 },
  ]);
  assert.deepEqual(list.map((x) => `${x.printer_id}:${x.camera_name}`), ['1:Chamber', '1:Top', '2:Printer camera']);
});

test('sync registers enabled cameras and removes the ones that went away', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { calls.push(`${init.method || 'GET'} ${decodeURIComponent(String(url))}`); return new Response('', { status: 200 }); };
  try {
    const r = await c.syncStreams([
      { stream_name: 'p1', enabled: true, _source: 'rtsps://bblp:x@192.0.2.10:322/streaming/live/1' },
      { stream_name: 'p1_c4', enabled: false, _source: 'rtsp://192.0.2.60/s' },
    ], new Set(['p1', 'p1_c4', 'p2']));
    assert.equal(r.registered, 1);
    assert.deepEqual([...r.streams], ['p1']);
    assert.ok(calls.some((x) => x.startsWith('PUT ') && x.includes('name=p1&src=rtsps://')));
    assert.ok(calls.includes(`DELETE ${c.GO2RTC_URL}/api/streams?src=p1_c4`));
    assert.ok(calls.includes(`DELETE ${c.GO2RTC_URL}/api/streams?src=p2`));
    assert.ok(!calls.some((x) => x.startsWith('DELETE') && x.endsWith('=p1')));
  } finally { globalThis.fetch = realFetch; }
});

test('a frame is a JPEG, and its result is the camera health', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]), { status: 200 });
    assert.ok(await c.frame('p5'));
    assert.equal(c.healthOf('p5').state, 'ONLINE');
    globalThis.fetch = async () => new Response('stream not found', { status: 404 });
    assert.equal(await c.frame('p5'), null);
    assert.equal(c.healthOf('p5').state, 'OFFLINE');
    globalThis.fetch = async () => { throw new Error('timeout'); };
    assert.equal(await c.frame('p6'), null);
    assert.equal(c.healthOf('p6').error, 'timeout');
    assert.equal(c.healthOf('never').state, 'UNKNOWN');
  } finally { globalThis.fetch = realFetch; }
});

test('an added camera on host "printer" follows its printer\'s address; any other host stays', () => {
  const p = { connection_type: 'octoprint', ip_address: '198.18.0.3' };
  assert.equal(c.onPrinter('rtsp://printer:8554/mk3s01', p), 'rtsp://198.18.0.3:8554/mk3s01');
  assert.equal(c.onPrinter('rtsp://user:pw@PRINTER:8554/cam', p), 'rtsp://user:pw@198.18.0.3:8554/cam');
  assert.equal(c.onPrinter('http://printer/webcam/?action=stream', { ip_address: '198.18.0.9' }),
    'http://198.18.0.9/webcam/?action=stream');
  assert.equal(c.onPrinter('rtsp://192.0.2.50:554/s', p), 'rtsp://192.0.2.50:554/s');
  assert.equal(c.onPrinter('rtsp://printer:8554/cam', { ip_address: '' }), 'rtsp://printer:8554/cam');
  assert.equal(c.onPrinter('rtsp://cam:p%40ss%2F@printer:8554/cam', p), 'rtsp://cam:p%40ss%2F@198.18.0.3:8554/cam', 'an encoded password stays encoded');
});

test('every Bambu Lab printer with an access code has its own camera; the H3C (N10) streams over RTSP', () => {
  const h3c = { connection_type: 'bambu', ip_address: '192.0.2.70', access_code: 'abc', model: 'N10' };
  assert.equal(c.supportsRtsp('N10'), true);
  assert.equal(c.supportsRtsp('H3C'), true);
  assert.equal(c.hasBuiltinCamera(h3c), true);
  assert.equal(c.builtinSource(h3c), 'rtsps://bblp:abc@192.0.2.70:322/streaming/live/1');
  // A model go2rtc cannot pull (the A1 mini) still has its camera, shown through the engine.
  assert.equal(c.hasBuiltinCamera({ ...h3c, model: 'N2S' }), true);
  assert.equal(c.hasBuiltinCamera({ ...h3c, model: 'Z9 (not yet known)' }), true);
  assert.equal(c.hasBuiltinCamera({ ...h3c, access_code: '' }), false);
  assert.equal(c.hasBuiltinCamera({ ...h3c, ip_address: '' }), false);
  assert.equal(c.hasBuiltinCamera({ connection_type: 'klipper', ip_address: '192.0.2.20' }), true);
  assert.equal(c.hasBuiltinCamera({ connection_type: 'prusalink', ip_address: '192.0.2.31' }), false);
});

// The camera list as the engine and the saved rows make it, with the database and the network stubbed.
async function listFor(printers, saved = []) {
  const { pool } = await import('../src/db.js');
  const realQuery = pool.query;
  const realFetch = globalThis.fetch;
  pool.query = async () => ({ rows: saved });
  globalThis.fetch = async (url) => {
    const u = String(url);
    const m = u.match(/\/api\/v1\/printers\/(\d+)$/);
    if (u.endsWith('/api/v1/printers/')) return Response.json(printers.map(({ access_code, ...p }) => p));
    if (m) return Response.json(printers.find((p) => p.id === Number(m[1])));
    return Response.json({ result: { webcams: [] } });
  };
  try {
    process.env.OPHQ_ENGINE_URL = 'http://openprinthq-engine:8000';
    return await c.cameraList({ base: 'http://engine', inst: { subdomain: 'single' }, userId: 0 }, { withSource: true });
  } finally {
    pool.query = realQuery; globalThis.fetch = realFetch; delete process.env.OPHQ_ENGINE_URL;
  }
}

test('the camera list holds the H3C\'s own camera with its label, then cameras added to it', async () => {
  const list = await listFor(
    [{ id: 8, name: 'H3C', connection_type: 'bambu', model: 'N10', ip_address: '192.0.2.70', access_code: 'abc' },
     { id: 3, name: 'MK4S', connection_type: 'prusalink', ip_address: '192.0.2.35' }],
    [{ id: 1, printer_id: 8, kind: 'builtin', name: 'Chamber cam', enabled: true },
     { id: 2, printer_id: 8, kind: 'extra', name: 'Nozzle cam', source: 'rtsp://printer:8554/nozzle', enabled: true }]);
  assert.deepEqual(list.map((x) => [x.printer_id, x.kind, x.camera_name, x.stream_name]),
    [[8, 'builtin', 'Chamber cam', 'p8'], [8, 'extra', 'Nozzle cam', 'p8_c2']]);
  assert.equal(list[0].vendor, 'bambu');
  assert.equal(list[0].live, true);
  assert.equal(list[1]._source, 'rtsp://192.0.2.70:8554/nozzle');
  const api = c.forApi(list);
  assert.ok(api.every((x) => !Object.keys(x).some((k) => k.startsWith('_'))));
  assert.ok(!JSON.stringify(api).includes('abc'), 'no access code leaves');
});

test('a Bambu model go2rtc cannot pull is listed as pictures from the engine', async () => {
  const [cam] = await listFor([{ id: 4, name: 'A1 mini', connection_type: 'bambu', model: 'N2S', ip_address: '192.0.2.71', access_code: 'x' }]);
  assert.equal(cam.kind, 'builtin');
  assert.equal(cam.live, false);
  assert.equal(cam.source, 'engine');
  assert.equal(cam._source, null);
});

test('the default camera is the first one in the shown order: chamber, then own, then added', () => {
  const list = c.orderCameras([
    { printer_id: 1, kind: 'extra', camera_name: 'Nozzle', id: 3 },
    { printer_id: 1, kind: 'builtin', camera_name: 'Printer camera', id: null },
    { printer_id: 1, kind: 'extra', camera_name: 'Chamber', id: 7 },
  ]);
  assert.deepEqual(list.map((x) => x.camera_name), ['Chamber', 'Printer camera', 'Nozzle']);
});

test('a printer\'s own Bambu camera comes from the engine first, then go2rtc; Online follows the picture', async () => {
  const realFetch = globalThis.fetch;
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]);
  const seen = [];
  try {
    globalThis.fetch = async (url) => {
      seen.push(String(url));
      if (String(url).includes('/camera/snapshot')) return new Response(jpeg, { status: 200 });
      return new Response('', { status: 200 });   // go2rtc: nothing from the camera
    };
    const cam = { kind: 'builtin', vendor: 'bambu', printer_id: 8, stream_name: 'p8', _source: 'rtsps://x@h:322/s' };
    assert.ok(await c.cameraFrame(cam, 'http://engine'));
    assert.ok(seen[0].startsWith('http://engine/api/v1/printers/8/camera/snapshot'));
    assert.equal(c.healthOf('p8').state, 'ONLINE');

    // An added camera is go2rtc's alone, and go2rtc's empty answer is no picture.
    seen.length = 0;
    const extra = { kind: 'extra', vendor: 'bambu', printer_id: 8, stream_name: 'p8_c2', _source: 'rtsp://h/s' };
    assert.equal(await c.cameraFrame(extra, 'http://engine'), null);
    assert.ok(seen.every((u) => !u.includes('/camera/snapshot')));
    assert.equal(c.healthOf('p8_c2').state, 'OFFLINE');
    assert.equal(c.videoOf('p8_c2'), false);

    // The engine failing falls back to go2rtc.
    globalThis.fetch = async (url) => (String(url).includes('/camera/snapshot')
      ? new Response('busy', { status: 503 }) : new Response(jpeg, { status: 200 }));
    assert.ok(await c.cameraFrame(cam, 'http://engine'));
    assert.equal(c.videoOf('p8'), true);
  } finally { globalThis.fetch = realFetch; }
});

test('only stream names this module makes are cleaned out of go2rtc', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ p4: {}, p4_c1: {}, p9_ext: {}, u7_p3: {}, 'my-own': {}, p: {} });
    assert.deepEqual(await c.ownStreamsInGo2rtc(), ['p4', 'p4_c1', 'p9_ext', 'u7_p3']);
    globalThis.fetch = async () => { throw new Error('down'); };
    assert.deepEqual(await c.ownStreamsInGo2rtc(), []);
  } finally { globalThis.fetch = realFetch; }
});

test('an MJPEG camera stream is passed through as a stream; other answers are not', () => {
  assert.equal(c.isLiveStream('multipart/x-mixed-replace; boundary=frame'), true);
  assert.equal(c.isLiveStream('Multipart/X-Mixed-Replace;boundary=x'), true);
  assert.equal(c.isLiveStream('multipart/form-data; boundary=x'), false);
  assert.equal(c.isLiveStream('image/jpeg'), false);
  assert.equal(c.isLiveStream(null), false);
});

// A Klipper printer's network, stubbed: Moonraker's webcam list and what each camera URL answers.
function klipperNet(webcams, answers) {
  const seen = [];
  return {
    seen,
    fetch: async (url) => {
      const u = String(url);
      if (u.endsWith('/server/webcams/list')) return Response.json({ result: { webcams } });
      seen.push(u);
      const type = answers[u];
      if (!type) return new Response('not found', { status: 404 });
      return new Response('x', { status: 200, headers: { 'content-type': type } });
    }
  };
}

const MJPEG = 'multipart/x-mixed-replace; boundary=frame';
const PAXX = [{ name: 'case', enabled: true, service: 'webrtc-camerastreamer',
  stream_url: '/webcam/webrtc', snapshot_url: '/webcam/snapshot.jpg' }];

test('a Klipper webcam is tried at the usual stream names beside its snapshot and stream', () => {
  assert.deepEqual(c.streamCandidates('http://192.0.2.58/webcam/webrtc', 'http://192.0.2.58/webcam/snapshot.jpg'), [
    'http://192.0.2.58/webcam/webrtc',
    'http://192.0.2.58/webcam/stream.mjpg', 'http://192.0.2.58/webcam/stream', 'http://192.0.2.58/webcam/?action=stream']);
  assert.deepEqual(c.streamCandidates('http://192.0.2.20/webcam/?action=stream', 'http://192.0.2.20/webcam/?action=snapshot').slice(0, 2),
    ['http://192.0.2.20/webcam/?action=stream', 'http://192.0.2.20/webcam/stream.mjpg']);
});

test('a WebRTC-listed Klipper webcam plays its MJPEG stream; the answer is kept for a while', async () => {
  const realFetch = globalThis.fetch;
  const net = klipperNet(PAXX, {
    'http://192.0.2.58/webcam/webrtc': 'text/html',
    'http://192.0.2.58/webcam/stream.mjpg': MJPEG,
  });
  globalThis.fetch = net.fetch;
  c.forgetStreamProbes();
  try {
    const p = { connection_type: 'klipper', ip_address: '192.0.2.58' };
    assert.equal(await c.klipperLiveSource(p, PAXX), 'http://192.0.2.58/webcam/stream.mjpg');
    const n = net.seen.length;
    assert.equal(await c.klipperLiveSource(p, PAXX), 'http://192.0.2.58/webcam/stream.mjpg');
    assert.equal(net.seen.length, n, 'not checked again straight away');
  } finally { globalThis.fetch = realFetch; c.forgetStreamProbes(); }
});

test('a Klipper webcam with no MJPEG stream keeps what Moonraker lists', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = klipperNet(PAXX, { 'http://192.0.2.59/webcam/snapshot.jpg': 'image/jpeg' }).fetch;
  c.forgetStreamProbes();
  try {
    assert.equal(await c.klipperLiveSource({ connection_type: 'klipper', ip_address: '192.0.2.59' }, PAXX), null);
    assert.equal(await c.klipperLiveSource({ connection_type: 'klipper', ip_address: '192.0.2.59' }, null), null);
    assert.equal(await c.klipperLiveSource({ connection_type: 'klipper', ip_address: '192.0.2.59' }, [{ enabled: false, stream_url: '/s' }]), null);
  } finally { globalThis.fetch = realFetch; c.forgetStreamProbes(); }
});

test("a Klipper printer's own camera plays its stream, and the engine's camera on the same stream is listed once", async () => {
  const { pool } = await import('../src/db.js');
  const realQuery = pool.query;
  const realFetch = globalThis.fetch;
  const u1 = { id: 9, name: 'U1', connection_type: 'klipper', ip_address: '192.0.2.58', moonraker_port: 7125,
    external_camera_enabled: true, external_camera_type: 'mjpeg', external_camera_url: 'http://192.0.2.58/webcam/stream.mjpg' };
  const net = klipperNet(PAXX, { 'http://192.0.2.58/webcam/stream.mjpg': MJPEG });
  pool.query = async () => ({ rows: [] });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/api/v1/printers/')) return Response.json([u1]);
    if (u.endsWith('/api/v1/printers/9')) return Response.json(u1);
    return net.fetch(url);
  };
  c.forgetStreamProbes();
  try {
    process.env.OPHQ_ENGINE_URL = 'http://openprinthq-engine:8000';
    const ctx = { base: 'http://engine', inst: { subdomain: 'single' }, userId: 0 };
    let list = await c.cameraList(ctx, { withSource: true });
    assert.deepEqual(list.map((x) => [x.kind, x.stream_name, x._source, x.engine]),
      [['builtin', 'p9', 'http://192.0.2.58/webcam/stream.mjpg', true]]);
    // Another camera set on the engine is still listed as its own.
    u1.external_camera_url = 'http://192.0.2.99/cam.mjpg';
    list = await c.cameraList(ctx, { withSource: true });
    assert.deepEqual(list.map((x) => [x.stream_name, x.engine]), [['p9', false], ['p9_ext', true]]);
  } finally {
    pool.query = realQuery; globalThis.fetch = realFetch; delete process.env.OPHQ_ENGINE_URL; c.forgetStreamProbes();
  }
});

// What the network of a printer answers at the usual webcam path, for a list of one printer.
async function camerasOfOne(p, answer, saved = []) {
  const { pool } = await import('../src/db.js');
  const realQuery = pool.query;
  const realFetch = globalThis.fetch;
  const asked = [];
  pool.query = async () => ({ rows: saved });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/api/v1/printers/')) return Response.json([p]);
    if (u.endsWith(`/api/v1/printers/${p.id}`)) return Response.json(p);
    if (u.endsWith('/server/webcams/list')) return Response.json({ result: { webcams: [] } });
    asked.push(u);
    return answer();
  };
  process.env.OPHQ_ENGINE_URL = 'http://openprinthq-engine:8000';
  try {
    const list = await c.cameraList({ base: 'http://engine', inst: { subdomain: 'single' }, userId: 0 }, { withSource: true });
    return { list, asked };
  } finally { pool.query = realQuery; globalThis.fetch = realFetch; delete process.env.OPHQ_ENGINE_URL; }
}

test('a printer whose webcam is only guessed at lists a camera when one answers there, and none when nothing does', async () => {
  const none = () => new Response('bad gateway', { status: 502 });   // Mainsail with no webcam service behind it
  const cam = () => new Response('x', { status: 200, headers: { 'content-type': MJPEG } });
  const refused = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  const away = () => { throw new TypeError('fetch failed'); };
  for (const connection_type of ['klipper', 'octoprint']) {
    const p = { id: 5, name: 'voron01', connection_type, ip_address: '192.0.2.90' };
    for (const gone of [none, refused]) {
      c.forgetStreamProbes();
      assert.deepEqual((await camerasOfOne(p, gone)).list, [], connection_type);
      assert.deepEqual((await camerasOfOne(p, gone)).asked, [], 'not asked again straight away');
    }
    c.forgetStreamProbes();
    assert.equal((await camerasOfOne(p, cam)).list[0]?.stream_name, 'p5');
    assert.equal((await camerasOfOne(p, none)).list.length, 1, 'a webcam seen once stays listed when it stops');
    c.forgetStreamProbes();
    assert.equal((await camerasOfOne(p, away)).list.length, 1, 'a printer that cannot be reached: not known, so kept');
    c.forgetStreamProbes();
    const named = [{ id: 1, printer_id: 5, kind: 'builtin', name: 'Toolhead', enabled: true }];
    assert.equal((await camerasOfOne(p, none, named)).list[0]?.camera_name, 'Toolhead', 'one named here is kept');
  }
  c.forgetStreamProbes();
});

test('a printer on PrusaLink has no camera until one is set on it; a USB one plays through the engine', async () => {
  const mk4s = { id: 3, name: 'MK4S', connection_type: 'prusalink', ip_address: '192.0.2.35' };
  const nothing = () => new Response('', { status: 404 });
  assert.deepEqual((await camerasOfOne(mk4s, nothing)).list, []);
  const usb = { ...mk4s, external_camera_enabled: true, external_camera_type: 'usb', external_camera_url: '/dev/video0' };
  const { list: [cam] } = await camerasOfOne(usb, nothing);
  assert.deepEqual([cam.kind, cam.stream_name, cam.source, cam._source, cam.live], ['engine', 'p3_ext', 'engine', null, false]);
  assert.deepEqual((await camerasOfOne({ ...usb, external_camera_enabled: false }, nothing)).list, []);
});

test('an added RTSP camera is asked for its sound as well as its picture, and both its streams come and go together', async () => {
  const wyze = { kind: 'extra', stream_name: 'p3_c4', enabled: true, _source: 'rtsps://cam:p%40ss@192.0.2.13:322/stream0' };
  assert.deepEqual(c.streamsOf(wyze), [['p3_c4_src', wyze._source], ['p3_c4', 'ffmpeg:p3_c4_src#video=copy#audio=copy']]);
  for (const other of [{ ...wyze, _source: 'http://192.0.2.13/mjpeg' }, { ...wyze, kind: 'builtin' }, { ...wyze, kind: 'engine' }]) {
    assert.deepEqual(c.streamsOf(other), [['p3_c4', other._source]], other.kind);
  }
  assert.deepEqual(c.streamsOf({ ...wyze, _source: null }), []);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${String(url).split('?')[1] || ''}`);
    return init.method ? new Response('') : Response.json({ p3_c4: {}, p3_c4_src: {}, mine_src: {} });
  };
  try {
    const { registered, streams } = await c.syncStreams([wyze]);
    assert.deepEqual([registered, [...streams]], [1, ['p3_c4_src', 'p3_c4']]);
    assert.deepEqual(await c.ownStreamsInGo2rtc(), ['p3_c4', 'p3_c4_src']);
    calls.length = 0;
    await c.syncStreams([{ ...wyze, enabled: false }], streams);
    assert.deepEqual(calls, ['DELETE src=p3_c4_src', 'DELETE src=p3_c4']);
  } finally { globalThis.fetch = realFetch; }
});

test('a camera go2rtc already holds is not registered again, which would open it a second time', async () => {
  const cam = { kind: 'extra', stream_name: 'p4_c1', enabled: true, _source: 'rtsps://cam:one@192.0.2.14:322/stream0' };
  const held = new Set();
  let puts = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const q = new URL(String(url)).searchParams;
    if (init.method === 'PUT') { puts.push(q.get('name')); held.add(q.get('name')); return new Response(''); }
    if (init.method === 'DELETE') { held.delete(q.get('src')); return new Response(''); }
    return Response.json(Object.fromEntries([...held].map((n) => [n, {}])));
  };
  const added = async (camera) => { puts = []; assert.equal(await c.registerCamera(camera), true); return puts; };
  try {
    assert.deepEqual(await added(cam), ['p4_c1_src', 'p4_c1']);
    assert.deepEqual(await added(cam), []);
    assert.deepEqual(await added({ ...cam, _source: cam._source.replace('one', 'two') }), ['p4_c1_src', 'p4_c1'], 'a new password');
    held.clear();
    assert.deepEqual(await added(cam), ['p4_c1_src', 'p4_c1'], 'a go2rtc that lost it');
    await c.removeStream('p4_c1');
    assert.deepEqual(await added(cam), ['p4_c1_src', 'p4_c1'], 'removed and added again');
  } finally { globalThis.fetch = realFetch; }
});

test('go2rtc keeps an added RTSP camera open; one that gives no picture is left alone a while', async () => {
  const cam = { kind: 'extra', stream_name: 'p4_c2', printer_id: 4, enabled: true, _source: 'rtsps://192.0.2.14:322/stream0' };
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]);
  const kept = new Set(); let opened = 0; let pictures = 0; let answer = jpeg; let away = false;
  const realFetch = globalThis.fetch; const engine = process.env.OPHQ_ENGINE_URL;
  process.env.OPHQ_ENGINE_URL = 'http://openprinthq-engine:8000';     // single-tenant
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url)); const src = u.searchParams.get('src');
    if (u.pathname === '/api/preload') {
      if (init.method === 'PUT') { opened++; if (away) return new Response('no answer', { status: 500 }); kept.add(src); return new Response(''); }
      if (init.method === 'DELETE') return new Response('', { status: kept.delete(src) ? 200 : 500 });
      return Response.json(Object.fromEntries([...kept].map((n) => [n, { query: 'audio=&video=' }])));
    }
    if (u.pathname === '/api/frame.jpeg') { pictures++; return new Response(answer); }
    return Response.json({});
  };
  const five = () => Promise.all([1, 2, 3, 4, 5].map(() => c.cameraFrame(cam, null)));   // pages that open together
  try {
    assert.ok((await five()).every(Boolean));
    assert.ok((await five()).every(Boolean));
    assert.deepEqual([opened, pictures, [...kept]], [1, 10, ['p4_c2']]);
    answer = '';
    for (let i = 0; i < 5; i++) assert.equal(await c.cameraFrame(cam, null), null);
    assert.equal(pictures, 11, 'asked once, then left alone');
    assert.equal(c.healthOf('p4_c2').state, 'OFFLINE');
    // A new address: go2rtc lets go of the old connection before it gets the new one.
    assert.equal(await c.registerCamera({ ...cam, _source: 'rtsps://192.0.2.15:322/stream0' }), true);
    assert.deepEqual([...kept], []);
    // One that is away when it is asked for is asked again at its next use.
    away = true; answer = jpeg; await c.cameraFrame(cam, null);
    away = false; await c.cameraFrame(cam, null);
    assert.deepEqual([opened, [...kept]], [3, ['p4_c2']]);
    await c.removeStream('p4_c2');
    assert.deepEqual([...kept], [], 'a removed camera is let go');
    // Only an added RTSP camera: the others are pulled as before.
    for (const other of [{ ...cam, _source: 'http://192.0.2.14/mjpeg' }, { ...cam, kind: 'engine' }]) await c.cameraFrame(other, null);
    assert.equal(opened, 3);
  } finally {
    globalThis.fetch = realFetch;
    if (engine === undefined) delete process.env.OPHQ_ENGINE_URL; else process.env.OPHQ_ENGINE_URL = engine;
  }
});

test('the engine looks through the printer\'s own camera, else the first added one that is on', () => {
  const row = (kind, stream_name, more = {}) => ({ printer_id: 3, kind, stream_name, camera_name: stream_name, enabled: true, vendor: 'prusalink', ...more });
  assert.equal(c.engineShouldHold([row('extra', 'p3_c4', { id: 4 }), row('extra', 'p3_c9', { id: 9, camera_name: 'Chamber Cam' })]), 'p3_c9');
  assert.equal(c.engineShouldHold([row('extra', 'p3_c4', { id: 4, enabled: false })]), null);
  assert.equal(c.engineShouldHold([row('builtin', 'p3', { vendor: 'bambu' }), row('extra', 'p3_c4', { id: 4 })]), null, 'a Bambu Lab printer\'s own');
  assert.equal(c.engineShouldHold([row('builtin', 'p3', { vendor: 'bambu', enabled: false }), row('extra', 'p3_c4', { id: 4 })]), 'p3_c4', 'its own is switched off');
  assert.equal(c.engineShouldHold([row('builtin', 'p3', { vendor: 'octoprint' })]), 'p3', 'a webcam set up after the printer was added');
  assert.equal(c.engineShouldHold([row('engine', 'p3_ext'), row('extra', 'p3_c4', { id: 4 })]), null, 'one the engine found itself');
  assert.equal(c.engineShouldHold([]), null);
});

test('an added camera is given to the engine without its address, once, and taken back when it goes', async () => {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { sent.push([String(url), init.method, JSON.parse(init.body)]); return new Response('{}', { status: 200 }); };
  const list = [{ printer_id: 3, kind: 'extra', id: 4, stream_name: 'p3_c4', camera_name: 'Side', enabled: true, _source: 'rtsp://me:secret@192.0.2.60/s' }];
  const held = c.givenAddress('p3_c4');
  try {
    assert.equal(await c.tellEngine('http://engine', [{ id: 3 }], list), 1);
    assert.deepEqual(sent[0], ['http://engine/api/v1/printers/3', 'PATCH',
      { external_camera_url: held, external_camera_type: 'snapshot', external_camera_snapshot_url: held, external_camera_enabled: true }]);
    assert.ok(!JSON.stringify(sent).includes('secret'));
    const has = { id: 3, external_camera_url: held, external_camera_enabled: true };
    assert.equal(await c.tellEngine('http://engine', [has], list), 0, 'it has it already');
    assert.equal(await c.tellEngine('http://engine', [{ id: 3, external_camera_url: 'http://192.0.2.9/webcam', external_camera_enabled: false }], list), 0, 'its own stays');
    assert.equal(await c.tellEngine('http://engine', [has], []), 1);
    assert.deepEqual(sent[1][2], { external_camera_url: null, external_camera_type: null, external_camera_snapshot_url: null, external_camera_enabled: false });
    // and it is not listed a second time as the engine's camera
    assert.equal(c.engineCameraSource(has), null);
    assert.equal(c.engineOnlyCamera(has), false);
  } finally { globalThis.fetch = realFetch; }
});
