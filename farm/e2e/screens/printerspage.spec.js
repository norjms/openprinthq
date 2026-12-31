// The Printers page and what hangs on it: a person's own tiles, one action on several printers, the scan for every
// kind, a printer's note and nozzles, and the camera tab with its zoom and the line under the video.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';
import { printers } from './fixtures.mjs';

const BASE = process.env.BASE_PATH || '';
const HUB = `http://127.0.0.1:${Number(process.env.SCREENS_PORT || 4173) + 1}${BASE}`;
const E = '**/api/engine/api/v1';
const shot = async (page, name) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }); };
const NOZZLES = { nozzle_count: 2, rack: [], nozzles: [
  { extruder_index: 0, position: 'right', diameter_mm: 0.4, nozzle_type: 'hardened_steel', volume_type: 'High Flow', source: 'mqtt' },
  { extruder_index: 1, position: 'left', diameter_mm: 0.6, nozzle_type: 'hardened_steel', volume_type: 'Standard', source: 'manual' }] };

test.use({ viewport: { width: 1440, height: 900 } });

test('a person chooses the buttons and parts of their tiles', async ({ page }) => {
  let saved;
  await page.route('**/api/appearance', (r) => { if (r.request().method() === 'PUT') { saved = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); } return r.fulfill({ json: { config: null } }); });
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  const tile = page.getByRole('article', { name: 'H2D-01' });
  await expect(tile.getByRole('button', { name: 'Light on H2D-01' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Tiles', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Printer tiles' });
  await box.getByLabel('Light', { exact: true }).check();
  await box.getByRole('button', { name: 'Move Light earlier' }).click();
  await box.getByLabel('Remove from the farm (asks first)', { exact: true }).uncheck();
  await box.getByLabel('File, time left and layer').check();
  await box.getByLabel('Firmware').uncheck();
  await shot(page, 'tiles-dialog');
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box).toHaveCount(0);
  await expect(tile.getByRole('button', { name: 'Light on H2D-01' })).toHaveAttribute('aria-pressed', 'true');
  await expect(tile.getByRole('button', { name: 'Remove H2D-01' })).toHaveCount(0);
  await expect(tile.getByText('Gear housing, plate 2 of 3')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Firmware' })).toHaveCount(0);
  expect(saved.printerTiles.buttons.order.slice(0, 4)).toEqual(['resume', 'pause', 'light', 'stop']);
  expect(saved.printerTiles.buttons.hidden).toEqual(['remove']);
  await shot(page, 'tiles');
});

test('the firmware list links to the file for a Prusa printer', async ({ page }) => {
  const row = { model: 'MK4S', update_available: true, latest_version: '9.2.0', download_url: 'https://example.com/MK4S.bbf', release_notes: "Copy the file to a USB stick. PrusaLink doesn't take firmware." };
  await page.route(`${E}/firmware/updates`, (r) => r.fulfill({ json: { updates_available: 2, updates: [{ ...row, printer_id: 2, printer_name: 'MK4S-01', current_version: '8.0.3' }, { ...row, printer_id: 1, printer_name: 'H2D-01', model: 'H2D', current_version: '01.02.00.00', latest_version: '01.03.00.00', release_notes: 'Fixes' }] } }));
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Check firmware' }).click();
  const list = page.getByRole('region', { name: 'Firmware' });
  await expect(list.getByText('Update to 9.2.0')).toBeVisible();
  await expect(list.getByRole('link', { name: 'Get the file' })).toHaveCount(1);
  await expect(list.getByRole('link', { name: 'Get the file' })).toHaveAttribute('href', row.download_url);
  await list.scrollIntoViewIfNeeded();
  await shot(page, 'firmware');
});

test('the firmware list never calls a check that failed up to date', async ({ page }) => {
  const row = (printer_id, printer_name, model, current_version, status, more) => ({ printer_id, printer_name, model, current_version, status, update_available: status === 'update_available', latest_version: null, reason: null, download_url: null, release_notes: null, ...more });
  await page.route(`${E}/firmware/updates`, (r) => r.fulfill({ json: { updates_available: 1, updates: [
    row(1, 'P3C-01', 'P3C', '01.01.00.00', 'update_available', { latest_version: '01.01.01.01' }),
    row(2, 'U1-01', 'Snapmaker U1', '2.2.0-paxx12-develop-7a94b56', 'newer_develop_build', { latest_version: '2.2.0-paxx12-develop-cf0fc0d' }),
    row(3, 'Voron', 'Voron 2.4', 'v0.13.0-120', 'up_to_date'),
    row(4, 'MK4S-01', 'MK4S', '9.0.0', 'failed', { reason: "Prusa's list of versions on GitHub couldn't be read. Try again in ten minutes." }),
    row(5, 'A350', 'Snapmaker A350', null, 'no_source', { reason: 'There is no list of versions for this printer that OpenPrintHQ can read.' }),
  ] } }));
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Check firmware' }).click();
  const list = page.getByRole('region', { name: 'Firmware' });
  await expect(list.getByText("1 update available, 1 couldn't be checked, 1 newer develop build, 1 without a source, 1 up to date")).toBeVisible();
  await expect(list.getByText('Up to date', { exact: true })).toHaveCount(1);
  await expect(list.getByText('Newer develop build', { exact: true })).toBeVisible();
  await expect(list.getByText('Try again in ten minutes')).toBeVisible();
  await list.scrollIntoViewIfNeeded();
  await shot(page, 'firmware-answers');
});

test('two tiles side by side on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  const a = await page.getByRole('article').nth(0).boundingBox(), b = await page.getByRole('article').nth(1).boundingBox();
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'tiles-phone');
});

test('one command to several printers asks first and says how each took it', async ({ page }) => {
  const sent = [];
  for (const id of [2, 4]) await page.route(`${E}/printers/${id}/status`, (r) => r.fulfill({ json: { connected: true, state: 'IDLE', name: 'P' + id, progress: 0 } }));
  await page.route(`${E}/printers/*/gcode`, (r) => {
    sent.push([r.request().url().match(/printers\/(\d+)/)[1], r.request().postDataJSON().command]);
    return r.request().url().includes('/4/') ? r.fulfill({ status: 400, json: { detail: 'Unknown command: MY_MACRO' } }) : r.fulfill({ json: { ok: true } });
  });
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Several printers' }).click();
  const box = page.getByRole('dialog', { name: 'Several printers' });
  await expect(box.getByLabel('H2D-01')).toBeDisabled();
  await box.getByRole('button', { name: 'Send a command' }).click();
  await box.getByLabel(/G-code or the name/).fill('MY_MACRO');
  await box.getByRole('button', { name: 'Pick all that can' }).click();
  await box.getByRole('button', { name: 'Send', exact: true }).click();
  expect(sent).toEqual([]);
  await expect(box.getByRole('alert')).toContainText('MK4S-01, V24-01');
  await shot(page, 'several-ask');
  await box.getByRole('button', { name: 'Yes, on 2 printers' }).click();
  await expect(box.getByText('Sent', { exact: true })).toBeVisible();
  await expect(box.getByText('Unknown command: MY_MACRO')).toBeVisible();
  expect(sent.sort()).toEqual([['2', 'MY_MACRO'], ['4', 'MY_MACRO']]);
});

test('loading picks the same slot on every idle printer that has it', async ({ page }) => {
  const sent = [];
  await page.route(`${E}/printers/1/status`, (r) => r.fulfill({ json: { connected: true, state: 'IDLE', name: 'H2D-01', ams: [{ id: 0, tray: [{ tray_type: 'PLA', tray_color: 'FF0000FF' }, { tray_type: 'PETG', tray_color: '00FF00FF' }] }] } }));
  await page.route(`${E}/printers/1/ams/load*`, (r) => { sent.push(new URL(r.request().url()).searchParams.get('tray_id')); return r.fulfill({ json: { ok: true } }); });
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Several printers' }).click();
  const box = page.getByRole('dialog', { name: 'Several printers' });
  await box.getByLabel('H2D-01', { exact: true }).check();
  await expect(box.getByRole('button', { name: 'Load', exact: true })).toBeDisabled();
  await box.getByLabel('The same slot on every printer').selectOption('A2');
  await box.getByRole('button', { name: 'Load', exact: true }).click();
  await box.getByRole('button', { name: 'Yes, on 1 printer' }).click();
  await expect(box.getByText('Loading', { exact: true })).toBeVisible();
  expect(sent).toEqual(['1']);
});

test('one scan for every kind fills in the printer picked', async ({ page }) => {
  await page.route(`${E}/discovery/**`, (r) => {
    const p = new URL(r.request().url()).pathname;
    if (/scan(\/status)?$/.test(p)) return r.fulfill({ json: { running: false, scanned: 254, total: 254 } });
    if (p.endsWith('/klipper/printers')) return r.fulfill({ json: [{ name: 'voron-350', ip_address: '192.0.2.70' }] });
    if (p.endsWith('/others/printers')) return r.fulfill({ json: [{ name: 'octopi', ip_address: '192.0.2.71', connection_type: 'octoprint', port: 5000 }] });
    return r.fulfill({ json: [{ name: 'A1 mini', model: 'A1 mini', ip_address: '192.0.2.72', serial: '0309' }] });
  });
  await page.goto(HUB + '/app/printers/add', { waitUntil: 'networkidle' });
  const box = page.getByTestId('scan-all');
  await expect(box.getByLabel('Kind of printer to look for')).toHaveValue('all');
  await box.getByRole('button', { name: 'Scan' }).click();
  await expect(box.getByRole('status')).toContainText('1 Bambu Lab, 1 Klipper, 1 OctoPrint', { timeout: 10_000 });
  await expect(box.getByRole('button', { name: /octopi/ })).toContainText('not tested yet');
  await expect(box.getByRole('button', { name: /A1 mini/ })).not.toContainText('not tested yet');
  await shot(page, 'scan-all');
  await box.getByRole('button', { name: /octopi/ }).click();
  await expect(page.getByTestId('not-tested')).toContainText('nobody has run OpenPrintHQ with a real OctoPrint printer');
  await expect(page.getByLabel('IP address or host name *')).toHaveValue('192.0.2.71');
  await page.getByLabel('API key *').fill('sample');
  let body;
  await page.route(`${E}/printers/probe`, (r) => r.fulfill({ json: { ok: true } }));
  await page.route(`${E}/printers/`, (r) => { if (r.request().method() === 'POST') { body = r.request().postDataJSON(); return r.fulfill({ json: { id: 9 } }); } return r.fallback(); });
  await page.getByRole('button', { name: 'Add printer' }).click();
  await expect.poll(() => body?.moonraker_port).toBe(5000);
});

test('brands nobody has tried are marked where a printer is picked', async ({ page }) => {
  const row = (vendor, model, mechanism_key, popularity_rank = 9) => ({ vendor, model, mechanism_key, popularity_rank, nozzle_count: 1 });
  await page.route(`${E}/printers/catalog*`, (r) => r.fulfill({ json: { printers: [row('BBL', 'Bambu Lab X1 Carbon', 'bambu_mqtt', 1), row('Voron', 'Voron 2.4 350', 'moonraker', 1), row('Creality', 'Creality K1', 'moonraker'),
    row('Prusa', 'Prusa MK4S', 'prusalink'), row('Snapmaker', 'Snapmaker U1', 'moonraker'), row('Snapmaker', 'Snapmaker J1', 'octoprint')] } }));
  await page.goto(HUB + '/app/printers/add', { waitUntil: 'networkidle' });
  const maker = page.getByLabel('Manufacturer');
  await expect(maker.locator('option', { hasText: 'not tested yet' })).toHaveText(['Creality (1), not tested yet', 'Voron (1), not tested yet']);
  await expect(page.getByRole('button', { name: 'Voron 2.4 350, not tested yet' })).toBeVisible();
  await page.locator('details.browse summary').click();
  await expect(page.locator('.vendor', { hasText: 'Duet' })).toContainText('not tested yet');
  await expect(page.locator('.vendor', { hasText: 'Bambu Lab' })).not.toContainText('tested');
  await shot(page, 'add-untested');
  await maker.selectOption('Snapmaker');
  await expect(page.getByLabel('Model').locator('option', { hasText: 'not tested yet' })).toHaveText(['Snapmaker J1, not tested yet']);
  await page.getByLabel('Model').selectOption('Snapmaker U1');
  await expect(page.getByTestId('not-tested')).toHaveCount(0);
  await page.getByRole('button', { name: 'Change' }).click();
  await maker.selectOption('Voron');
  await page.getByLabel('Model').selectOption('Voron 2.4 350');
  await expect(page.getByTestId('not-tested')).toContainText('nobody has run OpenPrintHQ with a real Voron 2.4 350 printer');
  await shot(page, 'add-untested-form');
});

test('a note, the nozzles fitted and the hours printed', async ({ page }) => {
  const puts = [];
  await page.route(`${E}/printers/1/auto-clear`, (r) => r.fulfill({ status: 404, json: { detail: 'not here' } }));
  await page.route(`${E}/printers/1/nozzles*`, (r) => r.fulfill({ json: NOZZLES }));
  await page.route(`${E}/printers/1/nozzles/*`, (r) => { puts.push([r.request().method(), r.request().url().split('/').pop(), r.request().postDataJSON()]); return r.fulfill({ json: NOZZLES }); });
  await page.route(`${E}/maintenance/printers/1`, (r) => r.fulfill({ json: { total_print_hours: 412.2, maintenance_items: [] } }));
  await page.route(`${E}/maintenance/printers/1/hours*`, (r) => { puts.push(['hours', new URL(r.request().url()).searchParams.get('total_hours')]); return r.fulfill({ json: {} }); });
  await page.route(`${E}/printers/1`, (r) => { if (r.request().method() === 'PATCH') { puts.push(['note', r.request().postDataJSON().notes]); return r.fulfill({ json: {} }); } return r.fallback(); });
  await page.goto(HUB + '/app/printers/1', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Printer settings' });
  await box.getByRole('group', { name: 'Right nozzle' }).getByLabel('Size').selectOption('0.6');
  await expect(box.getByText('Right nozzle saved.')).toBeVisible();
  await box.getByRole('button', { name: 'Follow the printer instead' }).click();
  await box.getByLabel('Hours this printer has printed in all').fill('1500');
  await box.getByRole('button', { name: 'Set hours' }).click();
  await expect(box.getByText('Print hours saved.')).toBeVisible();
  await box.getByLabel('Note about this printer').fill('Spare 0.6 nozzle in drawer 3');
  await shot(page, 'printer-settings');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('printer-note')).toHaveText('Spare 0.6 nozzle in drawer 3');
  expect(puts).toEqual([['PUT', '0', { diameter_mm: 0.6, nozzle_type: 'hardened_steel', volume_type: 'High Flow' }], ['DELETE', '1', null], ['hours', '1500'], ['note', 'Spare 0.6 nozzle in drawer 3']]);
});

test('the camera tab zooms, says what the printer does under the video, and a double-click leaves', async ({ page, context }) => {
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('article', { name: 'H2D-01' }).getByRole('button', { name: 'Open the camera full screen in a new tab' }).click()]);
  const line = tab.getByTestId('print-line');
  await expect(line).toContainText('Gear housing, plate 2 of 3');
  await expect(line).toContainText('62%');
  const stage = tab.getByRole('group', { name: /Camera picture/ });
  const s = await stage.boundingBox(), l = await line.boundingBox();
  expect(s.y + s.height).toBeLessThanOrEqual(l.y + 1);          // under the video, not on it
  await tab.mouse.move(s.x + 300, s.y + 200);
  await tab.mouse.wheel(0, -500);
  await expect(tab.getByRole('button', { name: 'Show the whole picture' })).not.toHaveText('100%');
  await shot(tab, 'camera-tab');
  await tab.getByRole('button', { name: 'Show the whole picture' }).click();
  await expect(tab.getByTestId('zoomed')).toHaveAttribute('style', /scale\(1\)/);
  const gone = tab.waitForEvent('close');
  await stage.dblclick({ position: { x: 300, y: 200 } });
  await gone;
});

test('when the photo at the end of a print is taken', async ({ page }) => {
  test.skip(BASE.startsWith('/apps/'), "under a hub this card is on the hub's Settings page");
  let body;
  await page.route(`${E}/settings`, (r) => { if (r.request().method() === 'PATCH') { body = r.request().postDataJSON(); return r.fulfill({ json: {} }); } return r.fulfill({ json: { finish_photo_moment: 'best', finish_photo_delay_seconds: 10 } }); });
  await page.goto(HUB + '/app/settings?tab=printing', { waitUntil: 'networkidle' });
  const box = page.getByTestId('finish-photo');
  await box.getByLabel(/Some seconds after the end/).check();
  await expect.poll(() => body).toEqual({ finish_photo_moment: 'after' });
  await box.getByLabel('Seconds after the end', { exact: true }).fill('25');
  await box.getByLabel('Seconds after the end', { exact: true }).blur();
  await expect.poll(() => body).toEqual({ finish_photo_delay_seconds: 25 });
  await shot(page, 'finish-photo');
});

test('a printer picked by maker and model gets the short model name, and a wrong serial number is said', async ({ page }) => {
  const sent = [];
  await page.route(`${E}/printers/`, (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const body = r.request().postDataJSON();
    sent.push(body);
    return body.defer_connection_test ? r.fulfill({ json: { id: 9 } })
      : r.fulfill({ status: 400, json: { detail: { code: 'printer_says_nothing', message: 'The printer accepts the access code but sends nothing for this serial number.' } } });
  });
  await page.goto(HUB + '/app/printers/add?vendor=bambu', { waitUntil: 'networkidle' });
  await page.getByLabel('Display name *').fill('X1 Carbon #1');
  await page.getByLabel('IP address or host name *').fill('192.0.2.72');
  await page.getByLabel('Serial number *').fill('00M00A000000000');
  await page.getByLabel(/Access code/).fill('12345678');
  await page.getByRole('button', { name: 'Add printer' }).click();
  const box = page.getByTestId('printer-refused');
  await expect(box).toContainText('sends nothing for this serial number');
  await box.scrollIntoViewIfNeeded();
  await shot(page, 'add-wrong-serial');
  await box.getByRole('button', { name: 'Add anyway' }).click();
  await expect.poll(() => sent.map((b) => !!b.defer_connection_test)).toEqual([false, true]);
});

test('a PrusaLink password the printer turns away is said before the printer is saved', async ({ page }) => {
  let added = 0;
  await page.route(`${E}/printers/probe`, (r) => r.fulfill({ json: { ok: true, key_ok: r.request().postDataJSON().api_key === 'right' } }));
  await page.route(`${E}/printers/`, (r) => { if (r.request().method() === 'POST') { added++; return r.fulfill({ json: { id: 9 } }); } return r.fallback(); });
  await page.goto(HUB + '/app/printers/add?vendor=prusa', { waitUntil: 'networkidle' });
  await page.getByLabel('Display name *').fill('MK4S');
  await page.getByLabel('IP address or host name *').fill('192.0.2.73');
  await page.getByLabel('PrusaLink password *').fill('wrong');
  await page.getByRole('button', { name: 'Add printer' }).click();
  await expect(page.getByTestId('printer-refused')).toContainText("doesn't accept this password");
  await shot(page, 'add-wrong-password');
  expect(added).toBe(0);
  await page.getByLabel('PrusaLink password *').fill('right');
  await page.getByRole('button', { name: 'Add printer' }).click();
  await expect.poll(() => added).toBe(1);
});

test("a printer's name, address and access code are changed in its settings", async ({ page }) => {
  let patch;
  await page.route(`${E}/printers/1/auto-clear`, (r) => r.fulfill({ status: 404, json: { detail: 'not here' } }));
  await page.route(`${E}/printers/1/nozzles*`, (r) => r.fulfill({ json: NOZZLES }));
  await page.route(`${E}/maintenance/printers/1`, (r) => r.fulfill({ json: { total_print_hours: 412.2, maintenance_items: [] } }));
  await page.route(`${E}/printers/1`, (r) => { if (r.request().method() === 'PATCH') { patch = r.request().postDataJSON(); return r.fulfill({ json: {} }); } return r.fallback(); });
  await page.goto(HUB + '/app/printers/1', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Printer settings' });
  await expect(box.getByLabel('Name', { exact: true })).toHaveValue('H2D-01');
  await box.getByLabel('Name', { exact: true }).fill('');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box.getByRole('alert')).toHaveText('The printer needs a name.');
  await box.getByLabel('Name', { exact: true }).fill('Left H2D');
  await box.getByLabel('IP address or host name').fill('192.0.2.99');
  await box.getByLabel('Access code').fill('87654321');
  await shot(page, 'printer-connection');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box).toHaveCount(0);
  expect(patch).toMatchObject({ name: 'Left H2D', ip_address: '192.0.2.99', access_code: '87654321' });
  expect(patch).not.toHaveProperty('model');
});

test('a tile says what its button could not do, and that the printer is out of service', async ({ page }) => {
  await page.route(`${E}/printers/`, (r) => r.fulfill({ json: printers.map((p) => (p.id === 1 ? { ...p, out_of_service: true, out_of_service_reason: 'Waiting for a new hotend' } : p)) }));
  await page.route(`${E}/printers/1/print/pause`, (r) => r.fulfill({ status: 409, json: { detail: 'The printer is in a step that cannot be paused' } }));
  await page.goto(HUB + '/app/printers', { waitUntil: 'networkidle' });
  const tile = page.getByRole('article', { name: 'H2D-01' });
  await expect(tile.getByTestId('out-of-service')).toHaveText('Out of service: Waiting for a new hotend');
  await expect(tile.getByRole('button', { name: 'Resume print' })).toBeDisabled();
  await tile.getByRole('button', { name: 'Pause printer' }).click();
  await expect(tile.getByTestId('tile-error')).toHaveText('The printer is in a step that cannot be paused');
  await shot(page, 'tile-says');
});
