// Farm > Printers and Alarms: a printer's error in words, with its code small and never alone. The farm's answers are
// stood in for, in the form backend/app/services/printer_status.py gives them.
import { test, expect } from '@playwright/test';

const base = { online: true, ready: false, out_of_service: false, nozzle_temp: 25, bed_temp: 24, error: null, error_message: null, error_detail: null,
  error_action: null, error_code: null, reported_code: null, alerts: [], mx_due: [], last_result: null };
const say = (title, detail, action, code = null, severity = 'serious', key = code) => ({ title, detail, action, code, severity, key, message: [title, detail, action].filter(Boolean).map((x) => x.replace(/\.?$/, '.')).join(' ') });
const showing = (p, a, others = []) => ({ ...base, ...p, error: a.title, error_message: a.message, error_detail: a.detail, error_action: a.action, error_code: a.code, reported_code: a.key, alerts: [a, ...others] });

const FEED = say('AMS C slot 1 feed resistance is too high', null, 'Please reduce the feed resistance, decrease the rotation resistance of the spool, and avoid having the filament tube too long and excessively bent.', '0702-2000-0002-0025');
const CAMERA = say('Nozzle Camera is malfunctioning', 'If this issue occurs multiple times during printing, please contact customer support.', null, '0C00-0100-0002-0014');
const printers = [
  showing({ id: 1, name: 'H2C', model: 'H2C', state: 'pause', busy: true, progress: 20, job: 'Raizer_BL', layer: 49, total_layers: 243 }, FEED, [CAMERA]),
  showing({ id: 2, name: 'Voron', model: 'Voron 2.4', state: 'failed', busy: false }, say("The bed isn't heating as it should", 'Klipper stopped the printer to be safe.', "Turn the printer off and check the bed's heater and temperature sensor connections.")),
  showing({ id: 3, name: 'MK4S', model: 'MK4S', state: 'attention', busy: true }, say('The printer needs attention', "It is waiting for someone, for example to load filament or answer a question. It doesn't say why over the network.", "Look at the printer's screen.")),
  showing({ id: 4, name: 'K1', model: 'K1 Max', state: 'failed', busy: false }, say('Unknown error (code KEY999)', 'There is no description for this code yet.', "Look at the printer's screen.", 'KEY999')),
  { ...base, id: 5, name: 'H2D', model: 'H2D', state: 'running', busy: true, progress: 62, job: 'Gear housing' }
];
const farm = { plate_checks_on: false, capabilities: ['alarms', 'printers'], farm_label: 'the farm', farm_kind: 'openprinthq', checks: [], recent_checks: [], queue: [],
  blocked: 0, history: [], timeline: [], plates: [], maintenance: [], printers, printers_error: null, reasons: [], synced_at: new Date().toISOString() };
const NUMBER = /\b[0-9A-F]{16}\b|\b[0-9A-F]{4}_[0-9A-F]{4}\b/;

test('every kind of printer says what is wrong in words', async ({ page }, info) => {
  const posted = [];
  await page.route('**/api/farm', (r) => r.fulfill({ json: farm }));
  await page.route('**/api/farm/hidden-errors', (r) => { if (r.request().method() === 'POST') posted.push(r.request().postDataJSON()); return r.fulfill({ json: { hidden: [] } }); });
  await page.route('**/api/farm/alarms/summary', (r) => r.fulfill({ json: { active: 4, unacknowledged: 4, by_severity: {}, printers: [], printer_names: [] } }));
  await page.route('**/api/farm/alarms?*', (r) => r.fulfill({ json: { alarms: printers.filter((p) => p.error).map((p, i) => ({ id: i + 1, printer_id: p.id, printer_name: p.name, source: 'x', code: '0702_0025',
    severity: 'serious', active: true, first_seen: new Date(Date.now() - 6e5).toISOString(), ...p.alerts[0], error_code: p.error_code })) } }));
  await page.goto('/farm');
  await page.getByRole('tab', { name: 'Printers' }).click();
  await expect(page.getByText('AMS C slot 1 feed resistance is too high')).toBeVisible();
  await expect(page.getByText("The bed isn't heating as it should")).toBeVisible();
  await expect(page.getByText('The printer needs attention')).toBeVisible();
  await expect(page.getByText('Unknown error (code KEY999)')).toBeVisible();
  expect(await page.locator('main, body').first().innerText()).not.toMatch(NUMBER);
  await page.getByRole('button', { name: /H2C.*AMS C slot 1/s }).click();
  const box = page.getByRole('alert').filter({ hasText: 'AMS C slot 1' });
  await expect(box).toContainText('Please reduce the feed resistance');
  await expect(box).toContainText('Code 0702-2000-0002-0025');
  await expect(page.getByText('Nozzle Camera is malfunctioning.')).toBeVisible();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/printer-errors-${info.project.name}.png` });
  const hide = page.getByRole('button', { name: 'Hide this error on H2C' });
  await hide.click();
  expect(posted).toEqual([{ code: '0702-2000-0002-0025', printer: 'H2C' }]);
  await page.getByRole('tab', { name: /Alarms/ }).click();
  await expect(page.getByRole('cell', { name: /AMS C slot 1 feed resistance is too high/ })).toBeVisible();
  expect(await page.locator('table').innerText()).not.toMatch(NUMBER);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/printer-alarms-${info.project.name}.png` });
});
