// A camera's sign-in, typed as it is: the hub does the encoding, whatever the characters.
// All names, passwords and addresses here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';

const a = await import('../src/camera-address.js');
const HARD = ['p@ss', 'a#b', 'a/b', 'a?b', 'a:b', '100%', '50%25', 'x%40y', 'wow!', ' two words ', "it's", 'q"q', 'a&b=c', 'a+b',
  '{}[]|\\^`<>', '$;,*()~', 'pässwörd', '密码', '🔑', '@', ':', '/', '#', '%', 'p@10.0.0.9', 'a@b/c#d?e:f%g h!'];
/** What a program that reads addresses the usual way finds in one. */
const login = (u) => { const x = new URL(u); return [decodeURIComponent(x.username), decodeURIComponent(x.password), x.host, x.pathname]; };

test('a user name and password given apart are taken letter for letter, whatever is in them', () => {
  for (const p of HARD) {
    const r = a.cameraSource({ url: 'rtsps://192.0.2.13:322/stream0', username: 'cam', password: p });
    assert.deepEqual(login(r.source), ['cam', p, '192.0.2.13:322', '/stream0'], p);
    const u = a.cameraSource({ url: 'rtsp://camera.local:554/s', username: p, password: 'x' });
    assert.equal(login(u.source)[0], p, `as a user name: ${p}`);
  }
});

test('an address pasted whole works with a plain password in it', () => {
  for (const p of ['p@ss', 'a#b', 'a/b', 'a?b', 'a:b', '100%', 'wow!', 'two words', 'a@b/c#d?e:f%g h!', '12/34', 'a\\b', 'x/@y', '@#/?:%! ']) {
    const r = a.cameraSource({ url: `rtsps://cam:${p}@192.0.2.13:322/stream0` });
    assert.deepEqual(login(r.source), ['cam', p, '192.0.2.13:322', '/stream0'], p);
  }
  for (const p of ['p@ss', 'a#b', 'a/b', 'a?b', 'a:b', '100%', 'two words']) {
    const r = a.cameraSource({ url: `rtsp://cam:${p}@camera.local/s` });
    assert.deepEqual(login(r.source), ['cam', p, 'camera.local', '/s'], `with a name for a host: ${p}`);
  }
  assert.deepEqual(login(a.cameraSource({ url: 'rtsp://cam:a#b@[2001:db8::5]:554/s' }).source), ['cam', 'a#b', '[2001:db8::5]:554', '/s']);
  assert.deepEqual(login(a.cameraSource({ url: 'rtsp://cam:a@b/c@printer:8554/s' }).source), ['cam', 'a@b/c', 'printer:8554', '/s']);
});

test('an address that is already encoded stays as it is, however often it is read', () => {
  for (const u of ['rtsp://user:pw@192.0.2.50:554/stream1', 'rtsps://cam:p%40ss%23%2F%25@192.0.2.13:322/stream0',
    'rtsp://user@192.0.2.50/s', 'rtsp://:pw@192.0.2.50/s', 'rtsp://camera.local:554/a%20b?x=%40#backchannel=0', 'http://192.0.2.51/mjpeg',
    'http://cam:p%E9ss@192.0.2.51/mjpeg']) {
    assert.equal(a.properAddress(u), u);
    assert.equal(a.properAddress(a.properAddress(u)), u);
  }
  assert.equal(a.properAddress('rtsp://user:p@ss@192.0.2.50/s'), 'rtsp://user:p%40ss@192.0.2.50/s', 'one stored before this was read');
});

test('an @ in the path or query is not taken for a sign-in', () => {
  const keep = ['http://192.0.2.9:8080/stream?to=me@example.com', 'http://u:p@192.0.2.9/stream?to=me@example.com',
    'http://streamer:1984/api/stream.mjpeg?src=rtsp://u:p@192.0.2.5/s'];
  for (const u of keep) assert.equal(a.properAddress(u), u);
  assert.equal(a.cameraSource({ url: 'rtsp://cam/path@2x', username: 'u', password: 'a@b' }).source, 'rtsp://u:a%40b@cam/path@2x');
  assert.equal(a.cameraSource({ url: 'rtsp://cam:se@cret/x@mycam/s', username: 'cam', password: 'x' }).error, a.TWO_WAYS, 'an unclear sign-in in the address as well');
});

test('an address that can be read two ways is refused, never guessed at, and the message holds none of it', () => {
  for (const u of ['rtsp://cam:se@cret/x@mycam/s', 'rtsp://cam:12/cret@mycam/s', 'rtsp://cam:a/secret@one/two@three/s',
    'rtsp://cam:se@10.0.0.1/cret@10.0.0.2/s']) {
    const r = a.cameraSource({ url: u });
    assert.equal(r.source, undefined);
    assert.equal(r.error, a.TWO_WAYS);
    assert.doesNotMatch(r.error, /cret|mycam/);
  }
});

test('what is not an address, or would break the request to the camera, is refused', () => {
  for (const u of ['exec:ffmpeg -i x', 'ffmpeg:rtsp://x', 'file:///etc/passwd', '', 'rtsp://', 'rtsp://a b', 'rtsp://h:99999/s', 'rtsp://u:p@/s', 'rtsp://u:\ud800@h/s', 'x'.repeat(2000)]) {
    assert.equal(a.cameraSource({ url: u }).error, a.NOT_AN_ADDRESS, u.slice(0, 30));
  }
  const url = 'rtsp://192.0.2.1/s';
  for (const password of ['a\r\nX: y', 'a\u0000', 'x'.repeat(300), '\ud800', 5, {}]) assert.equal(a.cameraSource({ url, username: 'u', password }).error, a.BAD_LOGIN);
  assert.equal(a.cameraSource({ url: 'rtsp://u:a%0D%0AX@192.0.2.1/s' }).error, a.BAD_LOGIN);
});

test('changing a camera keeps what is not given, the sign-in above all', () => {
  const saved = 'rtsps://cam:p%40ss@192.0.2.13:322/stream0';
  const now = (x) => a.cameraSource(x, saved).source;
  assert.equal(now({ url: 'rtsps://192.0.2.14:322/stream1' }), 'rtsps://cam:p%40ss@192.0.2.14:322/stream1', 'a new address');
  assert.equal(now({ password: 'n#w' }), 'rtsps://cam:n%23w@192.0.2.13:322/stream0', 'a new password');
  assert.equal(now({ username: 'other' }), 'rtsps://other:p%40ss@192.0.2.13:322/stream0', 'a new user name');
  assert.equal(now({ url: 'rtsp://a:b/c@192.0.2.14/s' }), 'rtsp://a:b%2Fc@192.0.2.14/s', 'a new address with its own sign-in');
  assert.equal(now({ username: '', password: '' }), 'rtsps://192.0.2.13:322/stream0', 'the sign-in taken away');
  assert.equal(a.cameraSource({ password: 'x' }, 'not an address').error, a.NOT_AN_ADDRESS);
});

test('an address is shown without its sign-in, a plain password included', () => {
  assert.equal(a.withoutLogin('rtsps://cam:p%40ss@192.0.2.13:322/stream0'), 'rtsps://192.0.2.13:322/stream0');
  assert.equal(a.withoutLogin('rtsps://cam:a@b/c#d@192.0.2.13:322/stream0'), 'rtsps://192.0.2.13:322/stream0');
  assert.equal(a.withoutLogin('rtsp://cam:12/cret@mycam/s'), null, 'not shown at all when unclear');
  assert.equal(a.hasLogin('rtsp://u@h/s'), true);
  assert.equal(a.hasLogin('rtsp://h/s'), false);
  assert.deepEqual(['rtsp://u@h/s', 'rtsp://u:p@h/s', 'rtsp://h/s'].map(a.hasPassword), [false, true, false]);
});
