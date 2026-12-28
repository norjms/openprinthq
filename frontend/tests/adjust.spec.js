// A model's Files tab: an OpenSCAD script opens with its own settings beside the model in 3D, and the result is saved as
// an STL. The hub reads the script; OpenSCAD's part is stood in for with STLs it made earlier (tests/files).
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR || '';
const read = (n) => readFileSync(new URL(`./files/${n}`, import.meta.url));

test('an adjustable model', async ({ page }, info) => {
  const asked = [], kept = [];
  await page.request.post('/api/models/1/files', { multipart: { files: { name: 'name-plate.scad', mimeType: 'application/octet-stream', buffer: read('name-plate.scad') } } });
  await page.route('**/api/files/*/adjust', async (r) => {
    if (r.request().method() === 'POST') { kept.push(r.request().postDataJSON()); return r.fulfill({ json: { new: true, file: { id: 99, filename: 'Zoe.stl' } } }); }
    const d = await (await r.fetch()).json(); return r.fulfill({ json: { ...d, ready: true } });
  });
  await page.route('**/api/files/*/adjust/preview', (r) => { const { values } = r.request().postDataJSON(); asked.push(values);
    return values.name === 'bad' ? r.fulfill({ status: 422, json: { detail: 'OpenSCAD could not make this model.' } }) : r.fulfill({ contentType: 'model/stl', body: read(values.style === 'cut' ? 'cut.stl' : 'name-plate.stl') }); });
  await page.goto('/models/1');
  await page.getByRole('tab', { name: /^Files/ }).or(page.getByRole('button', { name: /^Files/ })).first().click();
  const row = page.getByRole('row', { name: /name-plate\.scad/ });
  await expect(row).toContainText('Adjustable');
  await row.getByRole('button', { name: 'Adjust' }).click();
  const box = page.getByRole('dialog', { name: 'Adjust name-plate' });
  await expect(box.getByTestId('adjust-state')).toHaveText('70 x 26 x 4.5 mm');
  await expect(box.getByRole('spinbutton', { name: 'Width in mm' })).toHaveValue('70');
  await box.getByRole('spinbutton', { name: 'Width in mm' }).fill('90');
  await box.getByLabel('Name on the plate').fill('Zoe');
  await box.getByLabel('Letters').selectOption('cut');
  await expect(box.getByTestId('adjust-state')).toHaveText('90 x 26 x 3 mm');
  expect(asked.at(-1)).toEqual({ width: 90, name: 'Zoe', style: 'cut' });
  await page.waitForTimeout(400);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/adjust-${info.project.name}.png` });
  await box.getByLabel('Name on the plate').fill('bad');
  await expect(box.getByTestId('adjust-state')).toHaveText('OpenSCAD could not make this model.');
  await box.getByLabel('Name on the plate').fill('Zoe');
  await box.getByLabel('Name of the new file').fill('Zoe');
  await box.getByRole('button', { name: 'Save as a new STL' }).click();
  await expect(box).toBeHidden();
  expect(kept).toEqual([{ values: { width: 90, name: 'Zoe', style: 'cut' }, name: 'Zoe' }]);
});
