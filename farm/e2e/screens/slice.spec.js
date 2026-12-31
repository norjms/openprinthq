// The Slice window: which printers it offers and why not the others, the plate on a Bambu Lab printer, and an error in words.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/slice-${name}.png` }) : null);
test.use({ viewport: { width: 1440, height: 900 } });

const H2D = 'Bambu Lab H2D 0.4 nozzle', MK4S = 'Prusa MK4S 0.4 nozzle';
const std = (name, more = {}) => ({ id: name, source: 'standard', name, ...more });
const PRESETS = { standard: {
  printer: [std(H2D), std(MK4S)],
  process: [std('0.20mm Standard @BBL H2D', { compatible_printers: [H2D] }), std('0.20mm STRUCTURAL @MK4S 0.4', { compatible_printers: [MK4S] })],
  filament: [std('Bambu ABS @BBL H2D', { filament_type: 'ABS', compatible_printers: [H2D] }), std('Bambu PLA Basic @BBL H2D', { filament_type: 'PLA', compatible_printers: [H2D] }),
    std('Generic PLA @Prusa MK4S', { filament_type: 'PLA', compatible_printers: [MK4S] })]
} };
const PRINTERS = {
  printers: [{ id: 1, name: 'H2D-01', preset: 'H2D-01 - OpenPrintHQ Farm', inherits: H2D, installed_plate: null }, { id: 2, name: 'MK4S-01', preset: 'MK4S-01 - OpenPrintHQ Farm', inherits: MK4S }],
  skipped: [{ id: 3, name: 'K1-01', why: 'The farm has no slicing profile for this model yet. Slice it in OrcaSlicer on a computer and upload the file' }]
};

async function open(page, filename, result) {
  const sent = [];
  await page.route('**/api/library-status', (r) => r.fulfill({ json: { available: false } }));
  await page.route('**/api/slicer/printers', (r) => r.fulfill({ json: PRINTERS }));
  await page.route(/\/engine\/api\/v1\/(library|queue|slicer|slice-jobs)/, async (r) => {
    const q = r.request(), to = q.url().replace(/^.*\/engine\/api\/v1/, '');
    if (q.method() === 'POST' && to.endsWith('/slice')) { sent.push(q.postDataJSON()); return r.fulfill({ status: 202, json: { job_id: 9 } }); }
    if (to.startsWith('/slice-jobs/')) return r.fulfill({ json: result });
    if (to.startsWith('/slicer/presets')) return r.fulfill({ json: PRESETS });
    if (to.startsWith('/slicer/')) return r.fulfill({ json: { printers: [] } });
    if (to.includes('/filament-requirements')) return r.fulfill({ json: { filaments: [] } });
    if (to.endsWith('/plates')) return r.fulfill({ json: { plates: [] } });
    if (/\/(folders|tags)|^\/queue/.test(to)) return r.fulfill({ json: [] });
    return r.fulfill({ json: [{ id: 3, filename, file_type: filename.split('.').pop(), file_size: 2e6, folder_id: null, created_at: new Date().toISOString(), print_count: 0, tags: [] }] });
  });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/files`);
  await page.getByRole('button', { name: 'Slice', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Process');
  return sent;
}
const pick = async (page, label, option) => { await page.getByRole('dialog').getByLabel(label, { exact: true }).click(); await page.getByRole('option', { name: option }).first().click(); };

test('a Bambu Lab printer is asked for its plate, a Prusa is not, and a printer that is no choice says why', async ({ page }) => {
  const sent = await open(page, 'Lamp shade.stl', { status: 'failed', error_status: 400, error_detail: "The model's filament can't be printed on the build plate that was chosen. Choose another plate.\nThe slicer said: Filaments are not compatible with the plate type." });
  const box = page.getByRole('dialog');
  await expect(box.getByText('Build plate on the printer')).toBeVisible();
  await expect(box.locator('#sd-bed')).toHaveValue('Textured PEI plate');
  await expect(box.locator('#sd-fil-1')).toHaveValue('Bambu PLA Basic @BBL H2D');
  await box.getByLabel('Printer', { exact: true }).click();
  await expect(page.getByRole('option', { name: /K1-01/ })).toContainText('Slice it in OrcaSlicer on a computer');
  await shot(page, 'printers');
  await page.keyboard.press('Escape');
  await pick(page, 'Build plate on the printer', /Cool plate/);
  await box.getByRole('button', { name: /^Slice/ }).click();
  await expect(box.locator('.err')).toContainText("can't be printed on the build plate");
  await expect(box.locator('.ok-msg')).toHaveCount(0);
  await expect(box.locator('.err')).toHaveCSS('white-space', 'pre-line');
  await shot(page, 'failed');
  expect(sent[0].bed_type).toBe('Cool Plate');
  await pick(page, 'Printer', /MK4S-01/);
  await expect(box.getByText('Build plate on the printer')).toHaveCount(0);
  await expect(box.locator('#sd-fil-1')).toHaveValue('Generic PLA @Prusa MK4S');
  await box.getByRole('button', { name: /^Slice/ }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].bed_type).toBeUndefined();
});

test('a project keeps the plate it was made for unless another is chosen', async ({ page }) => {
  const sent = await open(page, 'Plant pot.3mf', { status: 'completed', result: { library_file_id: 8, name: 'Plant pot.gcode.3mf' } });
  const box = page.getByRole('dialog');
  await expect(box.locator('#sd-bed')).toHaveValue('The one in the project file');
  await box.getByLabel(/Add to the print queue/).uncheck();
  await box.getByRole('button', { name: /^Slice/ }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].bed_type).toBeUndefined();
  await shot(page, 'project');
});
