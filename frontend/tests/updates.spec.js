// Settings, Updates (docs/updates.md): the release train, the switch, and each state of an update. The hub's
// answers are stubbed, since this hub has no installer. Every state fits the window at both sizes.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const at = (h) => new Date(Date.now() + h * 3600000).toISOString();
const rel = (number, changes = []) => ({ number, version: `2026.12.23-${number}`, published_at: at(-5), changes });
const STEPS = ['Check that nothing is printing', 'Back up your hub', 'Download the new version', 'Switch to it', 'Install each part', 'Check that everything works'];
const steps = (n) => STEPS.map((title, i) => ({ id: `s${i}`, title, status: i < n ? 'done' : i === n ? 'running' : 'pending' }));
const LAST = { result: 'installed', from: '2026.12.22-150', to: '2026.12.22-151', train: 'beta', automatic: false, at: at(-30), error: null };

function answer(over = {}, status = {}) {
  return {
    train: 'beta', automatic: false, can_change: true, installer: true, requested: null, status_at: at(0),
    trains: [{ id: 'stable', label: 'Stable', summary: 'Versions that ran on Beta for a while first. Changes least often.' },
      { id: 'beta', label: 'Beta', summary: 'Each new version as soon as it is out.' },
      { id: 'nightly', label: 'Nightly', summary: 'The newest work, built overnight. Published only if every build and test passes.' }],
    status: {
      running: { number: 151, version: '2026.12.22-151' }, train: 'beta', automatic: false,
      trains: { stable: null, beta: rel(155), nightly: rel(157) }, available: rel(155, ['Hub: release trains and automatic updates', 'Farm: printer pictures load faster']),
      failed_before: false, checked_at: at(-3), check_error: null, next_check: at(20), waiting: null, refused: null,
      backups: { set_up: true, last: at(-8) }, update: null, last: LAST, history: [LAST], ...status
    }, ...over
  };
}

async function open(page, state) {
  const calls = [];
  await page.route('**/api/updates/v1**', async (route) => {
    const r = route.request();
    if (r.method() !== 'GET') { calls.push([r.method(), new URL(r.url()).pathname, r.postDataJSON()]); Object.assign(state, typeof state.then === 'function' ? {} : r.postDataJSON() || {}); }
    await route.fulfill({ status: r.method() === 'POST' ? 202 : 200, json: state });
  });
  await page.goto('/settings?tab=updates', { waitUntil: 'networkidle' });
  return calls;
}

async function shot(page, info, name) {
  const dir = `${OUT}/${info.project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${dir}/updates_${name}.png` });
  const fits = await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1 && document.scrollingElement.scrollWidth <= innerWidth + 1);
  expect(fits, `${name}: the page scrolls`).toBe(true);
}

test('a version is ready: what changes, and Update now asks first', async ({ page }, info) => {
  const calls = await open(page, answer());
  await expect(page.getByTestId('version')).toHaveText('2026.12.22-151');
  await expect(page.getByTestId('ready')).toContainText('2026.12.23-155 is ready');
  await expect(page.getByText('Farm: printer pictures load faster')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Beta' })).toBeChecked();
  await expect(page.getByText('No version yet')).toBeVisible();
  await shot(page, info, 'ready');
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Update now' }).click();
  expect(calls).toEqual([]);
  page.once('dialog', (d) => { expect(d.message()).toContain('backed up first'); d.accept(); });
  await page.getByRole('button', { name: 'Update now' }).click();
  await expect.poll(() => calls.map((c) => c[1])).toEqual(['/api/updates/v1/install']);
});

test('the train and the switch are saved at once', async ({ page }) => {
  const calls = await open(page, answer());
  await page.getByRole('radio', { name: 'Nightly' }).check();
  await page.getByRole('switch', { name: 'Install new versions automatically' }).click();
  await expect(page.getByRole('switch', { name: 'Install new versions automatically' })).toHaveAttribute('aria-checked', 'true');
  expect(calls.map((c) => c[2])).toEqual([{ train: 'nightly' }, { automatic: true }]);
});

test('an empty train and an older one change nothing, and say so', async ({ page }, info) => {
  await open(page, answer({ train: 'stable' }, { train: 'stable', available: null }));
  await expect(page.getByText('Stable has no version yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update now' })).toHaveCount(0);
  await shot(page, info, 'empty');
  await page.unrouteAll();
  await open(page, answer({ train: 'stable' }, { train: 'stable', available: null, trains: { stable: rel(148), beta: rel(155), nightly: rel(157) } }));
  await expect(page.getByText('Stable is older than this hub')).toBeVisible();
});

test('waiting for a printer, updating, and going back', async ({ page }, info) => {
  await open(page, answer({ automatic: true }, { waiting: { code: 'UPDATE_PRINTING', message: 'A printer is printing.', detail: 'H2D, MK4S' } }));
  await expect(page.getByText('H2D, MK4S are printing')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update now' })).toBeDisabled();
  await shot(page, info, 'waiting');
  await page.unrouteAll();
  const update = { state: 'installing', version: '2026.12.23-155', from: '2026.12.22-151', automatic: true, started: at(0), steps: steps(4), detail: 'Start the database', fraction: 0.5, error: null };
  await open(page, answer({}, { update }));
  await expect(page.getByTestId('running')).toContainText('Step 5 of 6: install each part. Start the database.');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75');
  await shot(page, info, 'running');
  await page.unrouteAll();
  await open(page, answer({}, { update: { ...update, state: 'restoring' } }));
  await expect(page.getByText('Going back to 2026.12.22-151')).toBeVisible();
});

test('while the hub is away the page says so and comes back by itself', async ({ page }) => {
  const update = { state: 'installing', version: '2026.12.23-155', from: null, automatic: false, started: at(0), steps: steps(4), detail: '', fraction: null, error: null };
  await open(page, answer({}, { update }));
  await page.unrouteAll();
  await page.route('**/api/updates/v1**', (route) => route.fulfill({ status: 502, body: '' }));
  await expect(page.getByText('The hub is away for a moment.')).toBeVisible({ timeout: 10000 });
  await page.unrouteAll();
  await page.route('**/api/updates/v1**', (route) => route.fulfill({ json: answer({}, { running: { number: 155, version: '2026.12.23-155' }, available: null, last: { ...LAST, to: '2026.12.23-155' } }) }));
  await expect(page.getByTestId('version')).toHaveText('2026.12.23-155', { timeout: 15000 });
  await expect(page.getByText('You have the newest beta version')).toBeVisible();
});

test('an update that failed says why and may be tried again', async ({ page }, info) => {
  const last = { ...LAST, result: 'rolled_back', from: '2026.12.22-151', to: '2026.12.23-155', automatic: true, error: { code: 'UPDATE_CHECK_FAILED', message: 'A part did not work after the update.', detail: 'openprinthq-engine: unhealthy' } };
  await open(page, answer({}, { failed_before: true, last }));
  await expect(page.getByText('2026.12.23-155 did not work here')).toBeVisible();
  await expect(page.getByText('openprinthq-engine: unhealthy')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await shot(page, info, 'failed');
});

test('someone who may not change updates sees them, and a hub without the installer says so', async ({ page }) => {
  await open(page, answer({ can_change: false }));
  await expect(page.getByRole('radio', { name: 'Beta' })).toBeDisabled();
  await expect(page.getByRole('switch', { name: 'Install new versions automatically' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Update now' })).toBeDisabled();
  await page.unrouteAll();
  await open(page, answer({ installer: false, status: null, status_at: null }));
  await expect(page.getByText('This hub is updated where it was installed')).toBeVisible();
});
