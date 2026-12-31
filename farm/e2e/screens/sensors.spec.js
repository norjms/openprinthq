// Settings, Sensors and System. Every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';
const none = { printer_id: null, location_id: null, device_class: null, unit: null, value: null, alerting: false, reachable: true, block_print: false, notify_on_alert: false, alert_state: null, alert_above: null, alert_below: null };
const ROWS = [
  { ...none, id: 1, printer_id: 4, name: 'Enclosure door', entity_id: 'binary_sensor.p1s_door', kind: 'binary', device_class: 'door', state: 'on', alerting: true, alert_state: 'on', block_print: true },
  { ...none, id: 2, printer_id: 4, name: 'Enclosure', entity_id: 'sensor.p1s_temp', kind: 'numeric', unit: '°C', state: '38.42', value: 38.42 },
  { ...none, id: 1, location_id: 9, name: 'Humidity', entity_id: 'mqtt:zigbee2mqtt/dry box#humidity', kind: 'numeric', unit: '%', state: '17', value: 17, alert_above: 30 },
  { ...none, id: 2, location_id: 9, name: 'Battery', entity_id: 'mqtt:zigbee2mqtt/dry box#battery', kind: 'numeric', unit: '%', state: '80', value: 80, reachable: false }];

const DEVICES = [{ id: 3, name: 'Dry box ESP', host: '192.0.2.70', port: 6053, has_key: true, connected: true, problem: null },
  { id: 4, name: 'Shelf', host: 'shelf.local', port: 6053, has_key: false, connected: false, problem: 'No device was found under that name. Try its IP address.' }];
const ON_IT = [{ entity_id: 'esphome:3#sensor.humidity', name: 'Humidity', kind: 'numeric', device_class: 'humidity', unit: '%', state: '17.3' }, { entity_id: 'esphome:3#binary_sensor.lid', name: 'Lid', kind: 'binary', device_class: 'door', unit: null, state: 'off' }];

async function settings(page) {
  const asked = [], E = '**/engine/api/v1';
  const note = (r, json) => { asked.push([r.request().method(), new URL(r.request().url()).pathname.split('/v1/')[1], r.request().postDataJSON()]); return r.fulfill({ json }); };
  await page.route(`${E}/printers/**`, (r) => r.fulfill({ json: [{ id: 4, name: 'P1S-01', model: 'P1S' }] }));
  await page.route(`${E}/inventory/locations`, (r) => (r.request().method() === 'POST' ? note(r, { id: 12 }) : r.fulfill({ json: [{ id: 9, name: 'Dry box' }] })));
  await page.route(`${E}/ha-sensors/**`, (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() !== 'GET') return note(r, { id: 5 });
    if (u.pathname.endsWith('/mqtt-topic')) return r.fulfill({ json: { received: true, fields: [{ path: 'humidity', value: '21.4' }, { path: 'battery_low', value: 'off' }] } });
    if (u.pathname.endsWith('/entities')) return r.fulfill({ json: [{ entity_id: 'binary_sensor.k1_door', friendly_name: 'K1 door', state: 'off', domain: 'binary_sensor', device_class: 'door' }] });
    return r.fulfill({ json: ROWS });
  });
  await page.route(`${E}/esphome-devices/**`, (r) => {
    if (r.request().method() === 'POST' && r.request().postDataJSON().host === '192.0.2.99') return r.fulfill({ status: 400, json: { detail: 'The device wants its encryption key. It is in the device\'s ESPHome configuration, under api.' } });
    return r.request().method() !== 'GET' ? note(r, {}) : r.fulfill({ json: r.request().url().endsWith('/entities') ? ON_IT : DEVICES });
  });
  await page.route(`${E}/location-ha-sensors/**`, (r) => note(r, { id: 6 }));
  await page.route(`${E}/settings`, (r) => (r.request().method() === 'PATCH' ? note(r, {}) : r.fulfill({ json: { ha_enabled: true, ha_url: 'http://ha.example:8123', ha_token: '********', mqtt_enabled: false } })));
  await page.route(`${E}/settings/mqtt/status`, (r) => r.fulfill({ json: { connected: true } }));
  await page.route(`${E}/smart-plugs/ha/test-connection`, (r) => r.fulfill({ json: { success: false, error: 'Invalid access token' } }));
  await page.route(`${E}/system/live`, (r) => r.fulfill({ json: { cpu: { percent: 23.4, count: 8, load: 1.21, temperature_c: 54.5 }, memory: { total_bytes: 16e9, used_bytes: 6.4e9, percent_used: 41 }, disk: { total_bytes: 5e11, used_bytes: 4.6e11, free_bytes: 4e10, percent_used: 92 }, network: { scope: 'container', received_per_second: 1843200, sent_per_second: 20480 } } }));
  await page.route(`${E}/system/info`, (r) => r.fulfill({ json: { app: { version: '2.0' }, system: { platform: 'Linux', platform_release: '6.8', architecture: 'x86_64', uptime_formatted: '3d 4h' }, database: { version: 'PostgreSQL 16.9' }, storage: { database_size_formatted: '120.0 MB', archive_size_formatted: '3.4 GB' }, printers: { connected: 7, total: 8 } } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/settings`);
  return asked;
}

test('sensors by printer and place', async ({ page }) => {
  const asked = await settings(page);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await expect(page.getByRole('heading', { name: 'P1S-01' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dry box' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enclosure door: Open. Change' })).toContainText('holds jobs');
  await expect(page.getByRole('button', { name: 'Humidity: 17%. Change' })).toContainText('Alert above 30');
  await expect(page.getByRole('button', { name: 'Battery: Not answering. Change' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sensors.png` });
  await page.getByRole('button', { name: 'Humidity: 17%. Change' }).click();
  await page.getByLabel('Alert above').fill('25');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => asked.find((a) => a[0] === 'PATCH')).toEqual(['PATCH', 'location-ha-sensors/1', { name: 'Humidity', entity_id: 'mqtt:zigbee2mqtt/dry box#humidity', kind: 'numeric', device_class: null, unit: '%', alert_state: null, alert_above: 25, alert_below: null, notify_on_alert: false }]);
});

test('a topic is listened to and its value picked', async ({ page }) => {
  const asked = await settings(page);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await page.getByRole('button', { name: 'Add a sensor' }).click();
  await page.getByLabel('It belongs to').selectOption('new');
  await page.getByLabel('Name of the place').fill('Shelf');
  await page.getByRole('button', { name: 'MQTT topic' }).click();
  await page.getByLabel('Topic').fill('zigbee2mqtt/shelf');
  await page.getByRole('button', { name: 'Listen' }).click();
  await page.getByRole('button', { name: 'humidity 21.4' }).click();
  await page.getByLabel('Unit').fill('%');
  await page.getByLabel('Alert above').fill('45');
  await page.getByLabel('Send a notification').check();
  await expect(page.getByLabel(/Hold this printer/)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sensor-add.png` });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[0]).toEqual(['POST', 'inventory/locations', { name: 'Shelf' }]);
  expect(asked[1][2]).toMatchObject({ location_id: 12, name: 'humidity', entity_id: 'mqtt:zigbee2mqtt/shelf#humidity', alert_above: 45, notify_on_alert: true });
});

test('an ESPHome device says what it has, and one is picked', async ({ page }) => {
  const asked = await settings(page);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await page.getByRole('button', { name: 'Add a sensor' }).click();
  await page.getByLabel('It belongs to').selectOption('p4');
  await page.getByRole('button', { name: 'ESPHome' }).click();
  await page.getByLabel('Device').selectOption('3');
  await page.getByRole('button', { name: 'Lid off' }).click();
  await page.getByLabel('Alert when').selectOption({ label: 'Open' });
  await page.getByLabel(/Hold this printer/).check();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sensor-esphome.png` });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toEqual(['POST', 'ha-sensors/', { printer_id: 4, name: 'Lid', entity_id: 'esphome:3#binary_sensor.lid', kind: 'binary', device_class: 'door', unit: null, alert_state: 'on', alert_above: null, alert_below: null, notify_on_alert: false, block_print: true }]);
});

test('ESPHome devices are added and changed, and a key is only sent when typed', async ({ page }) => {
  const asked = await settings(page);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await page.getByRole('button', { name: 'Connections' }).click();
  const box = page.getByRole('region', { name: 'ESPHome devices' });
  await expect(box.getByText('No device was found under that name')).toBeVisible();
  await box.getByRole('button', { name: 'Change Dry box ESP' }).click();
  await expect(box.getByLabel('Encryption key')).toHaveValue('');
  await box.getByRole('button', { name: 'Save the device' }).click();
  await expect.poll(() => asked.at(-1)).toEqual(['PATCH', 'esphome-devices/3', { name: 'Dry box ESP', host: '192.0.2.70', port: 6053 }]);
  await box.getByRole('button', { name: 'Add an ESPHome device' }).click();
  await box.getByLabel('Device name').fill('Enclosure');
  await box.getByLabel('Device address').fill('192.0.2.99');
  await box.getByRole('button', { name: 'Add the device' }).click();
  await expect(box.getByRole('alert')).toContainText('wants its encryption key');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/esphome-devices.png` });
  await box.getByLabel('Device address').fill('192.0.2.98');
  await box.getByLabel('Encryption key').fill('QUJD');
  await box.getByRole('button', { name: 'Add the device' }).click();
  await expect(box.getByLabel('Encryption key')).toHaveCount(0);
  expect(asked.at(-1)).toEqual(['POST', 'esphome-devices/', { name: 'Enclosure', host: '192.0.2.98', port: 6053, encryption_key: 'QUJD' }]);
});

test('a saved token is never shown or sent', async ({ page }) => {
  const asked = await settings(page);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await page.getByRole('button', { name: 'Connections' }).click();
  await expect(page.getByLabel('Long-lived access token')).toHaveValue('');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sensor-connections.png` });
  await page.getByRole('button', { name: 'Save and test Home Assistant' }).click();
  await expect(page.getByRole('alert')).toContainText('is saved, but it doesn\'t answer as it should: Invalid access token');
  expect(asked.at(-1)[2]).toEqual({ ha_enabled: true, ha_url: 'http://ha.example:8123' });
  await page.getByLabel('Address').nth(1).fill('mqtt.example');
  await page.getByRole('button', { name: 'Save and test the broker' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'the farm is connected to it' })).toBeVisible();
});

test('the machine', async ({ page }) => {
  await settings(page);
  await page.getByRole('tab', { name: 'System' }).click();
  await expect(page.getByText('54.5°C')).toBeVisible();
  await expect(page.getByText('1.8 MB/s in')).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Disk' })).toHaveAttribute('aria-valuenow', '92');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/system.png` });
});
