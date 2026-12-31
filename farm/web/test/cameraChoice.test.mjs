// The camera list the Cameras panel and the live view share: which camera shows, and what its label says.
// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { camerasOf, currentCamera, sourceLabel, stillsFrom, kindLabel, cameraFormError, cameraPatch, engineStreamFor, engineStreamUrl, engineStreamFirst, hasCamera, stillName } from '../src/lib/cameraChoice.js';

const own = { printer_id: 8, kind: 'builtin', vendor: 'bambu', camera_name: 'Chamber cam', stream_name: 'p8', enabled: true, live: false, source: 'rtsps://192.0.2.70:322/streaming/live/1' };
const nozzle = { printer_id: 8, kind: 'extra', vendor: 'bambu', id: 2, camera_name: 'Nozzle cam', stream_name: 'p8_c2', enabled: true, live: true, source: 'rtsp://192.0.2.70:8554/nozzle' };
const other = { printer_id: 1, kind: 'builtin', vendor: 'bambu', camera_name: 'Printer camera', stream_name: 'p1', enabled: true, live: true, source: 'rtsps://x/' };

test("a printer's cameras are its own rows of the shared list", () => {
  assert.deepEqual(camerasOf([own, other, nozzle], '8').map((c) => c.stream_name), ['p8', 'p8_c2']);
  assert.deepEqual(camerasOf(null, 8), []);
});

test('a printer has a camera when one in the list is switched on, answering or not; no list, no answer', () => {
  assert.equal(hasCamera([own, other], 8), true);
  assert.equal(hasCamera([{ ...own, state: 'OFFLINE', live: false }], 8), true, 'one that is not answering is still a camera');
  assert.equal(hasCamera([own, other], '3'), false, 'the MK4S: nothing listed');
  assert.equal(hasCamera([{ ...own, enabled: false }], 8), false);
  assert.equal(hasCamera(null, 8), null);
  assert.equal(stillsFrom({ kind: 'engine', vendor: 'prusalink', source: 'engine' }), 'engine', 'a USB camera on the engine');
});

test('the live view shows the camera picked, else the first switched on', () => {
  const cams = [own, nozzle];
  assert.equal(currentCamera(cams, 'p8_c2'), nozzle);
  assert.equal(currentCamera(cams, null), own);
  assert.equal(currentCamera(cams, 'p8_c9'), own, 'a removed camera falls back to the first');
  assert.equal(currentCamera([{ ...own, enabled: false }, nozzle], 'p8'), nozzle, 'a switched-off camera is not shown');
  assert.equal(currentCamera([], 'p8'), null);
});

test('the bar label says what the shown camera plays as', () => {
  assert.equal(sourceLabel(own), 'live · engine', 'RTSP the printer does not serve: the engine streams it, not "live · rtsp"');
  assert.equal(sourceLabel({ ...nozzle, live: false }), 'stills', 'an added camera go2rtc cannot pull: pictures');
  assert.equal(sourceLabel(nozzle), 'live · rtsp');
  assert.equal(sourceLabel({ live: true, source: 'http://192.0.2.58/webcam/?action=stream' }), 'live · mjpeg');
  assert.equal(sourceLabel(null), '');
});

test("pictures of a Bambu printer's own camera come from the engine, of any other camera from its stream", () => {
  assert.equal(stillsFrom(own), 'engine');
  assert.equal(stillsFrom(nozzle), 'stream');
  assert.equal(stillsFrom({ ...own, vendor: 'klipper' }), 'stream');
  assert.equal(stillsFrom(null), 'engine');
  assert.equal(kindLabel('builtin'), "printer's own");
  assert.equal(kindLabel('extra'), 'added');
});

test('a camera needs a label, and an added one an address go2rtc can pull', () => {
  assert.equal(cameraFormError('Nozzle cam', 'rtsp://192.0.2.70:8554/nozzle'), null);
  assert.match(cameraFormError('  ', 'rtsp://x/y'), /label/);
  assert.match(cameraFormError('x'.repeat(61), 'rtsp://x/y'), /60/);
  assert.match(cameraFormError('Nozzle', 'file:///etc/passwd'), /rtsp/);
  assert.equal(cameraFormError('Nozzle', 'rtsp://cam:two words@192.0.2.70/s'), null, 'a plain password may hold a space: the server reads it');
  assert.equal(cameraFormError('Chamber cam', '', { needUrl: false }), null, 'renaming the printer\'s own camera');
});

test("a Bambu printer's own camera plays the engine's MJPEG stream when video does not play", () => {
  assert.equal(engineStreamFor(own), true);
  assert.equal(engineStreamFor(null), true, 'no camera known yet: the engine, as for stills');
  assert.equal(engineStreamFor(nozzle), false, 'an added camera has its own stream');
  assert.equal(engineStreamFor({ ...own, vendor: 'klipper' }), false);
  const u1 = { kind: 'builtin', vendor: 'klipper', stream_name: 'p9', enabled: true, live: true, source: 'http://192.0.2.58/webcam/stream.mjpg' };
  assert.equal(engineStreamFor({ ...u1, engine: true }), true, "the U1: the engine holds the same webcam");
  assert.equal(engineStreamFirst({ ...u1, engine: true }), true, 'MJPEG never plays as video: no wait for it to fail');
  assert.equal(engineStreamFirst({ ...u1, engine: false }), false, 'the engine has another camera, or none');
  assert.equal(engineStreamFirst({ ...own, live: true }), false, 'RTSP video plays: try it first');
  assert.equal(engineStreamFirst(own), true);
  assert.equal(engineStreamFirst(null), false);
  assert.equal(engineStreamUrl('/farm', 8), '/farm/api/engine/api/v1/printers/8/camera/stream?fps=10');
  assert.equal(engineStreamUrl('', '8', 5), '/api/engine/api/v1/printers/8/camera/stream?fps=5');
  assert.equal(engineStreamUrl('', 8, 99), '/api/engine/api/v1/printers/8/camera/stream?fps=30');
  assert.equal(engineStreamUrl('', 8, 'x'), '/api/engine/api/v1/printers/8/camera/stream?fps=10');
});

test('the camera form sends the user name and password exactly as typed, and only what was typed', () => {
  assert.deepEqual(cameraPatch({ name: ' Chamber ', url: ' rtsp://h/s ', username: 'cam', password: ' p@ss%40#/ ' }),
    { name: 'Chamber', url: 'rtsp://h/s', username: 'cam', password: ' p@ss%40#/ ' });
  assert.deepEqual(cameraPatch({ name: 'Chamber' }), { name: 'Chamber' }, 'renaming keeps the address and the sign-in');
  assert.deepEqual(cameraPatch({ name: 'Chamber', password: 'new' }), { name: 'Chamber', password: 'new' });
  assert.deepEqual(cameraPatch({ name: 'Chamber', username: 'x', password: 'y', forget: true }), { name: 'Chamber', username: '', password: '' });
});

test('a saved still says which printer, which camera and when', () => {
  const at = new Date(2026, 11, 31, 8, 5, 9);
  assert.equal(stillName('H2D-01', '', at), 'H2D-01 2026-12-31 08.05.09.jpg');
  assert.equal(stillName('A/B: 1', 'Chamber', at), 'A-B- 1 Chamber 2026-12-31 08.05.09.jpg');
});
