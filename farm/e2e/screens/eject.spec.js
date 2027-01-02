// Bed ejection and the plate check on a printer's page. Nothing here reaches a printer: every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const at = (r) => `http://127.0.0.1:${PORT + 1}${BASE}${r}`;
const SHOTS = process.env.SHOTS_DIR || '';
const SWEEP = { id: 3, name: 'Sweep', gcode: 'G28 Z\nG1 X0 F6000\nEJECT_PART', max_bed_temp_c: 35, timeout_s: 3600, settle_s: 30, max_consecutive: 5, allowed_plates: null, verify_with_camera: true, before_url: null, after_url: null };
const SVG = (extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#33383d"/><path d="M120 330 L520 330 L460 120 L180 120 Z" fill="#6d6249"/>${extra}</svg>`;

async function farm(page, { printer = {}, eject = {}, old = {}, profiles = [SWEEP], pics = [] } = {}) {
  const s = { asked: [], printer: { id: 4, name: 'V24-01', model: 'Voron 2.4', connection_type: 'klipper', show_bed_ejection: true, auto_eject: false, ejection_profile_id: null,
    plate_detection_enabled: false, plate_check_ignore: null, plate_check_both_cameras: false, external_camera_enabled: false, external_camera_url: null, ...printer }, profiles: [...profiles], pics: [...pics], old };
  const note = (r) => { let b = null; try { b = r.request().postDataJSON(); } catch { /* no body */ } s.asked.push([r.request().method(), new URL(r.request().url()).pathname.split('/api/v1')[1] || 'automation', b]); };
  const status = () => ({ printer_id: 4, auto_eject: s.printer.auto_eject, ejection_profile_id: s.printer.ejection_profile_id, consecutive_ejects: 0, ejecting: false, last: null, ...eject });
  await page.route('**/engine/api/v1/printers/4', (r) => { if (r.request().method() === 'PATCH') { note(r); Object.assign(s.printer, r.request().postDataJSON()); } return r.fulfill({ json: s.printer }); });
  await page.route('**/engine/api/v1/printers/4/status', (r) => r.fulfill({ json: { connected: true, state: 'IDLE', progress: 0, hms_errors: [] } }));
  await page.route('**/engine/api/v1/printers/4/eject', (r) => { if (r.request().method() === 'POST') { note(r); return r.fulfill({ json: { ...status(), ejecting: true } }); } return r.fulfill({ json: status() }); });
  await page.route('**/engine/api/v1/ejection-profiles**', (r) => {
    const m = r.request().method(); if (m === 'GET') return r.fulfill({ json: s.profiles });
    note(r); const id = Number(r.request().url().split('/').pop()) || 9, b = r.request().postDataJSON();
    s.profiles = [...s.profiles.filter((p) => p.id !== id), { ...b, id }]; return r.fulfill({ json: { ...b, id } });
  });
  await page.route('**/api/printer-automation', (r) => { if (r.request().method() === 'PUT') { note(r); return r.fulfill({ json: {} }); } return r.fulfill({ json: s.old }); });
  await page.route('**/camera/plate-detection/references', (r) => r.fulfill({ json: { references: s.pics } }));
  await page.route('**/camera/plate-detection/references/*/thumbnail**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: SVG(r.request().url().includes('/1/') ? '<rect x="150" y="318" width="120" height="6" fill="#e8e2d0"/>' : '') }));
  await page.route('**/camera/plate-detection/calibrate**', (r) => { const bad = new URL(r.request().url()).searchParams.get('not_ready') === 'true'; s.asked.push(['TAKE', bad]); s.pics.push({ index: s.pics.length, label: '', timestamp: `2026-12-28T0${s.pics.length}:00:00`, camera: null, not_ready: bad }); return r.fulfill({ json: { success: true, message: '', index: 0 } }); });
  await page.route('**/camera/check-plate**', (r) => r.fulfill({ json: { is_empty: false, difference_percent: 4.21, message: '[built-in] Objects detected on plate', needs_calibration: false, failure_reason: null } }));
  return s;
}

test('a profile is picked, its steps change places, and ejecting asks first', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const s = await farm(page);
  await page.goto(at('/app/printers/4'));
  const box = page.getByTestId('eject');
  await expect(page.getByTestId('eject-trial')).toContainText('never run on a real printer');
  await box.getByLabel('Ejection profile').selectOption({ label: 'Sweep' });
  await expect(box.getByLabel('Eject by itself after every finished print')).not.toBeChecked();
  await box.getByRole('button', { name: 'Edit', exact: true }).click();
  const ed = page.getByTestId('eject-editor');
  await ed.getByRole('button', { name: 'Move step 3 up' }).click();
  await expect(ed.getByLabel('Step 2', { exact: true })).toHaveValue('EJECT_PART');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/eject-editor.png` });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ed).toHaveCount(0);
  expect(s.asked.find((a) => a[1] === '/ejection-profiles/3')[2].gcode).toBe('G28 Z\nEJECT_PART\nG1 X0 F6000');
  await box.getByRole('button', { name: /Eject now/ }).click();
  expect(s.asked.some((a) => a[1].endsWith('/eject'))).toBe(false);
  await expect(box).toContainText('Is the way clear?');
  if (SHOTS) { await box.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/eject.png` }); }
  await box.getByRole('button', { name: 'Eject', exact: true }).click();
  await expect(box).toContainText('waits for the bed to cool');
});

test('the macro from before becomes a profile and is then forgotten', async ({ page }) => {
  const s = await farm(page, { profiles: [], old: { 4: { auto_eject: true, eject_gcode: 'EJECT_PART' } } });
  await page.goto(at('/app/printers/4'));
  await page.getByRole('button', { name: 'Make a profile of it' }).click();
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('EJECT_PART');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Make a profile of it' })).toHaveCount(0);
  expect(s.printer.ejection_profile_id).toBe(9);
  expect(s.asked.find((a) => a[1] === 'automation')[2]).toEqual({ 4: { auto_eject: false, eject_gcode: '' } });
  expect(s.printer.auto_eject).toBe(false);
});

test('the plate check keeps both kinds of picture and leaves out what is drawn', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const s = await farm(page);
  await page.goto(at('/app/printers/4'));
  const box = page.getByTestId('plate-check');
  await expect(box.getByRole('button', { name: 'Look now' })).toBeDisabled();
  await box.getByRole('button', { name: /The plate is empty/ }).click();
  await expect(box.getByAltText('The empty plate')).toHaveCount(1);
  await box.getByRole('button', { name: /Not ready: take/ }).click();
  await expect(box.getByAltText('A plate that is not ready')).toHaveCount(1);
  await box.getByLabel('Look before every print').check();
  await box.getByRole('button', { name: 'Look now' }).click();
  await expect(box).toContainText('Something is on the plate (4.2% different).');
  if (SHOTS) { await box.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/plate-check.png` }); }
  await box.getByRole('button', { name: /Parts that don't count/ }).click();
  const pic = page.getByRole('application', { name: 'Picture of the plate' });
  await expect(pic.locator('img')).toBeVisible();
  const r = await pic.boundingBox();
  await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.1); await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.75, r.y + r.height * 0.3, { steps: 4 }); await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Remove part 1' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/plate-zones.png` });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box.getByRole('button', { name: "Parts that don't count (1)" })).toBeVisible();
  const z = s.printer.plate_check_ignore[0];
  expect(z.x).toBeCloseTo(0.5, 1); expect(z.w).toBeCloseTo(0.25, 1); expect(z.camera).toBeUndefined();
});

test('an engine without the plate check shows no panel for it', async ({ page }) => {
  await farm(page, { printer: { plate_check_ignore: undefined } });
  await page.goto(at('/app/printers/4'));
  await expect(page.getByTestId('eject')).toBeVisible();
  await expect(page.getByTestId('plate-check')).toHaveCount(0);
});
