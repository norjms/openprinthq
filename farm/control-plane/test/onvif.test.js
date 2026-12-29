// The streams of an ONVIF camera: what go2rtc is asked, and its answer in choices and plain words. The answers below are
// what go2rtc 1.11.0 gave for its own ONVIF server and for a camera that refuses the sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';

const o = await import('../src/onvif.js');
const c = await import('../src/cameras.js');
const a = await import('../src/camera-address.js');

test("the camera's address: a host is enough, and a password goes in encoded", () => {
  assert.equal(o.onvifSource({ address: ' 192.0.2.60 ' }).source, 'onvif://192.0.2.60');
  assert.equal(o.onvifSource({ address: '192.0.2.60:8000', username: 'me', password: 'p@ss/w#' }).source, 'onvif://me:p%40ss%2Fw%23@192.0.2.60:8000');
  assert.equal(o.onvifSource({ address: 'http://192.0.2.60:2020/onvif/device_service' }).source, 'onvif://192.0.2.60:2020/onvif/device_service');
  for (const bad of ['', undefined, 'my camera']) assert.match(o.onvifSource({ address: bad }).error, /^Type the camera's address/);
});

test('the choices: every video stream in the camera\'s order, no snapshot, and never the sign-in', async (t) => {
  let asked;
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked = new URL(url);
    return new Response(JSON.stringify({ sources: [
      { name: 'Cam stream0', url: 'onvif://me:pa%40ss@192.0.2.60?subtype=main' }, { name: 'Cam stream1', url: 'onvif://me:pa%40ss@192.0.2.60?subtype=sub%201' },
      { name: 'Cam snapshot', url: 'onvif://me:pa%40ss@192.0.2.60?subtype=main&snapshot' }] }));
  });
  assert.deepEqual(await o.onvifStreams({ address: '192.0.2.60', username: 'me', password: 'pa@ss' }), { streams: [
    { name: 'Stream 1 (main)', url: 'onvif://192.0.2.60?subtype=main' }, { name: 'Stream 2 (sub 1)', url: 'onvif://192.0.2.60?subtype=sub%201' }] });
  assert.equal(asked.pathname, '/api/onvif');
  assert.equal(asked.searchParams.get('src'), 'onvif://me:pa%40ss@192.0.2.60');
});

test('what went wrong is said in plain words, without the sign-in', async (t) => {
  let answer = '';
  t.mock.method(globalThis, 'fetch', async () => new Response(answer, { status: 500 }));
  const says = async (text) => { answer = text; return (await o.onvifStreams({ address: '192.0.2.60', username: 'me', password: 'secret1' })).error; };
  assert.match(await says('onvif: wrong response 401 Unauthorized'), /refused the user name or password/);
  assert.match(await says('onvif: wrong response 400 Bad Request'), /refused the user name or password/);
  assert.match(await says('Post "http://192.0.2.60/onvif/device_service": dial tcp 192.0.2.60:80: connect: connection refused'), /^Nothing answers/);
  const odd = await says('malformed HTTP status code at onvif://me:secret1@192.0.2.60');
  assert.match(odd, /not as an ONVIF camera does/);
  assert.ok(!odd.includes('secret1'));
  t.mock.method(globalThis, 'fetch', async () => new Response('{"sources":[]}'));
  assert.match((await o.onvifStreams({ address: '192.0.2.60' })).error, /offers no video stream/);
});

test('a chosen stream is kept like an RTSP camera: signed in, shown without it, and passed through one connection', () => {
  const { source } = a.cameraSource({ url: 'onvif://192.0.2.60?subtype=main', username: 'me', password: 'pa@ss' });
  assert.equal(source, 'onvif://me:pa%40ss@192.0.2.60?subtype=main');
  assert.equal(c.redact(source), 'onvif://192.0.2.60?subtype=main');
  assert.deepEqual(c.streamsOf({ kind: 'extra', stream_name: 'p1_c2', _source: source }),
    [['p1_c2_src', source], ['p1_c2', 'ffmpeg:p1_c2_src#video=copy#audio=copy']]);
});
