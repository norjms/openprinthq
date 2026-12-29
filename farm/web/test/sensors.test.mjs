import test from 'node:test';
import assert from 'node:assert/strict';
import { alertText, body, bytes, entityOf, grouped, reading, source } from '../src/lib/sensors.js';

test('a reading as people read it', () => {
  const s = { reachable: true, kind: 'numeric', state: '41.52', value: 41.52, unit: '%' };
  assert.equal(reading(s), '41.5%');
  assert.equal(reading({ ...s, unit: 'ppm' }), '41.5 ppm');
  assert.equal(reading({ ...s, reachable: false }), 'Not answering');
  assert.equal(reading({ ...s, state: null, value: null }), 'No reading yet');
  assert.equal(reading({ reachable: true, kind: 'binary', state: 'on', device_class: 'door' }), 'Open');
  assert.equal(reading({ reachable: true, kind: 'binary', state: 'off' }), 'Off');
  assert.equal(alertText({ alert_above: 40, alert_below: 10 }), 'Alert below 10 or above 40');
  assert.equal(alertText({ alert_state: 'on', device_class: 'door' }), 'Alert when open');
  assert.equal(alertText({ alert_above: 0 }), 'Alert above 0');
});

test('where it is read, there and back', () => {
  for (const id of ['sensor.a', 'esphome:3#binary_sensor.lid', 'mqtt:zigbee2mqtt/dry box#humidity', 'mqtt:home/door']) assert.equal(entityOf(source(id)), id);
});

test('the form sends only what its kind has', () => {
  const f = { from: 'mqtt', topic: ' box ', path: 'h', name: ' Box ', kind: 'numeric', unit: '%', alert_state: 'on', alert_above: '0', alert_below: '', block_print: true, notify_on_alert: true };
  assert.deepEqual(body({ ...f, printer: true }), { name: 'Box', entity_id: 'mqtt:box#h', kind: 'numeric', device_class: null, unit: '%', alert_state: null, alert_above: 0, alert_below: null, notify_on_alert: true, block_print: true });
  assert.equal('block_print' in body({ ...f, printer: false }), false);
  const none = body({ ...f, printer: true, alert_above: '' });
  assert.deepEqual([none.notify_on_alert, none.block_print], [false, false]);
});

test('printers first, then places', () => {
  const g = grouped([{ id: 1, location_id: 5 }, { id: 2, printer_id: 9 }, { id: 3, printer_id: 9 }], [{ id: 9, name: 'P1S' }], [{ id: 5, name: 'Dry box' }]);
  assert.deepEqual(g.map((x) => [x.name, x.rows.length]), [['P1S', 2], ['Dry box', 1]]);
  assert.equal(bytes(1536), '1.5 KB');
  assert.equal(bytes(0), '0 B');
});
