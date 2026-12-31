// Slicing on a hub with no slicer service: the farm's printers can still be added, for files sliced elsewhere, and a slice that
// was skipped or failed says so in words. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const FOUND = [{ name: 'H2D-01', model: 'O1D', source: 'farm', url: '' }, { name: 'MK4S', model: null, source: 'farm', url: '' }, { name: 'X1C-02', model: 'BL-P001', source: 'farm', url: '' }];
const profile = (id, name, more = {}) => ({ id, name, engine: 'orca', engine_label: 'OrcaSlicer', machine_preset: '', imported: false, process_preset: null, tools: [], filament_slots: null,
  process_overrides: {}, machine_overrides: {}, use_model_settings: true, bed_type: null, dispatch: 'farm', farm_printer: name, active: true, is_default: false, hourly_rate: null, ...more });

async function shot(page, info, name) {
  const dir = `${OUT}/${info.project.name}`; mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/slicing-${name}.png` });
}
async function standIn(page, state) {
  await page.route('**/api/slicer/status', (r) => r.fulfill({ json: { configured: state.configured, health: state.configured ? { ok: true, busy: 0, slots: 2 } : null, engines: { orca: '2.3.1' }, profiles: state.profiles } }));
  await page.route('**/api/slicer/discover', (r) => r.fulfill({ json: FOUND }));
  await page.route(/\/api\/printer-profiles(\/\d+)?$/, async (r) => {
    const body = r.request().postDataJSON();
    state.calls.push([r.request().method(), body]);
    if (r.request().method() === 'POST') state.profiles.push(profile(state.profiles.length + 1, body.name, body));
    return r.fulfill({ json: state.profiles.at(-1) });
  });
}

test('without a slicer the farm\'s printers are added for files sliced elsewhere', async ({ page }, info) => {
  const state = { configured: false, profiles: [], calls: [] };
  await standIn(page, state);
  await page.goto('/slicing?tab=printers', { waitUntil: 'networkidle' });
  await expect(page.getByText('Print files you sliced elsewhere')).toBeVisible();
  await page.getByRole('button', { name: 'Add H2D-01' }).click();
  await expect(page.getByText('Prints files that were sliced elsewhere')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add H2D-01' })).toHaveCount(0);
  expect(state.calls[0]).toEqual(['POST', { name: 'H2D-01', machine_preset: '', dispatch: 'farm', farm_printer: 'H2D-01' }]);
  await shot(page, info, 'no-slicer');
});

test('with a slicer the farm\'s printers go by the names people know, and one without a preset says what it needs', async ({ page }, info) => {
  const state = { configured: true, profiles: [profile(1, 'H2D-01')], calls: [] };
  await standIn(page, state);
  await page.goto('/slicing?tab=printers', { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'Set up X1C-02 (X1 Carbon)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up MK4S', exact: true })).toBeVisible();
  await expect(page.getByText('No printer preset yet: press Edit and choose one to slice for it')).toBeVisible();
  await shot(page, info, 'printers');
});
