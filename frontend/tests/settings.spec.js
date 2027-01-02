// The one Settings page: the hub's settings and the print farm's together. Who sees what, that each card saves to the
// server it belongs to, the search, and that every old address still leads to the right place.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { ROLES, standIn } from './farm-stand-in.js';

const OUT = process.env.SHOTS_DIR || '';
async function shot(page, info, name) {
  if (!OUT) return;
  const dir = `${OUT}/${info.project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${dir}/${name}.png` });
}
const groups = (page) => page.locator('.rail nav a');
const part = (page, id) => page.locator(`[data-part="${id}"]`);
const parts = (page) => page.locator('[data-part]:visible').evaluateAll((els) => els.map((e) => e.dataset.part));

const ALL = ['Just for you', 'Printing', 'Slicing', 'Costs', 'Sensors', 'Alerts', 'Shop and orders', 'Accounts and model sites', 'Keys and other apps', 'Updates and backups', 'This installation'];
// What each role may change, group by group. Whoever may control the farm but not the hub gets the farm's part and no more.
const SEES = {
  owner: { groups: ALL, printing: ['plate-checks', 'print-warnings', 'no-new-jobs', 'power-circuits', 'finish-photo', 'failure-watch', 'printer-names'], accounts: ['bambu', 'orca-cloud', 'site-accounts', 'license-watch'], alerts: ['phone-alerts', 'alert-ways', 'farm-alerts', 'discord'], keys: ['api-keys', 'claude', 'farm-keys'], installation: ['time-zone', 'crafts', 'machine', 'camera-relay', 'logs', 'farm-accounts'] },
  admin: { groups: ALL, printing: ['plate-checks', 'print-warnings', 'no-new-jobs', 'finish-photo', 'failure-watch'], accounts: ['site-accounts', 'license-watch'], alerts: ['phone-alerts', 'alert-ways', 'farm-alerts'], keys: ['api-keys', 'claude', 'farm-keys'], installation: ['time-zone', 'crafts', 'machine'] },
  member: { groups: ['Just for you', 'Printing', 'Costs', 'Sensors', 'Alerts', 'Keys and other apps', 'This installation'], printing: ['no-new-jobs', 'finish-photo', 'failure-watch'], alerts: ['phone-alerts', 'farm-alerts'], keys: ['farm-keys'], installation: ['machine'] },
  'farm control only': { groups: ['Just for you', 'Printing', 'Costs', 'Sensors', 'Alerts', 'Keys and other apps', 'This installation'], printing: ['no-new-jobs', 'finish-photo', 'failure-watch'], alerts: ['phone-alerts', 'farm-alerts'], keys: ['farm-keys'], installation: ['machine'] },
  viewer: { groups: ['Just for you', 'Alerts', 'Keys and other apps'], alerts: ['phone-alerts'], keys: ['farm-keys'] }
};

for (const role of Object.keys(ROLES)) {
  test(`${role}: sees the settings they may change, and no others`, async ({ page }, info) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await standIn(page, role);
    await page.goto('/settings');
    await expect(groups(page)).toHaveText(SEES[role].groups);
    for (const g of ['printing', 'accounts', 'alerts', 'keys', 'installation']) {
      await page.goto(`/settings?tab=${g}`);
      if (!SEES[role][g]) { await expect(page.getByTestId('not-yours')).toBeVisible(); continue; }
      await expect.poll(() => parts(page), g).toEqual(SEES[role][g]);
      await shot(page, info, `settings-${role.replaceAll(' ', '-')}-${g}`);
    }
    await expect(page.getByTestId('rest')).toHaveCount(role === 'owner' ? 0 : 1);
    expect(errors).toEqual([]);
  });
}

test('every group opens, fits and has its cards', async ({ page }, info) => {
  await standIn(page);
  await page.goto('/settings');
  for (const name of ALL) {
    await groups(page).filter({ hasText: new RegExp(`^${name}$`) }).click();
    await expect(groups(page).filter({ hasText: new RegExp(`^${name}$`) })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-part] .ah-card').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await shot(page, info, `settings-${name.toLowerCase().replaceAll(' ', '-')}`);
    const wide = await page.evaluate(() => { const c = document.querySelector('.ah-shell__content'); return c.scrollWidth - c.clientWidth; });
    expect(wide, `${name} is wider than the window`).toBeLessThanOrEqual(1);
  }
  // One title each: two cards with the same name would leave people guessing.
  await page.goBack();
  await expect(groups(page).filter({ hasText: 'Updates and backups' })).toHaveAttribute('aria-current', 'page');
});

test("the farm's settings are saved to the farm", async ({ page }) => {
  const { engine, kept, sent } = await standIn(page);
  await page.goto('/settings?tab=printing');
  await part(page, 'no-new-jobs').getByRole('checkbox').check();
  await part(page, 'no-new-jobs').getByLabel('No new jobs from').fill('21:30');
  await part(page, 'no-new-jobs').getByRole('button', { name: 'Save' }).click();
  await expect(part(page, 'no-new-jobs')).toContainText('Saved.');
  expect(JSON.parse(engine.queue_no_new_jobs)).toMatchObject({ on: true, from: '21:30' });
  await expect(part(page, 'power-circuits').getByLabel('H2D')).toHaveValue('Circuit A');
  await part(page, 'power-circuits').getByLabel('MK4S').fill('Circuit B');
  await part(page, 'power-circuits').getByRole('button', { name: 'Save circuits' }).click();
  await expect(part(page, 'power-circuits')).toContainText('Circuits saved.');
  expect(kept.circuits).toEqual({ 1: 'Circuit A', 2: 'Circuit B' });
  await part(page, 'finish-photo').getByLabel(/At the last layer/).check();
  await expect.poll(() => engine.finish_photo_moment).toBe('last_layer');

  await page.goto('/settings?tab=costs');
  await part(page, 'electricity').getByLabel('Currency').selectOption('EUR');
  await expect.poll(() => engine.currency).toBe('EUR');
  const price = page.getByTestId('electricity');
  await price.getByLabel('Price per kWh').fill('0.31');
  await price.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => engine.energy_cost_per_kwh).toBe('0.31');

  await page.goto('/settings?tab=installation');
  await part(page, 'logs').getByLabel('What the farm does').fill('syslog://siem.example:514');
  await part(page, 'logs').getByRole('button', { name: 'Save' }).first().click();
  await expect.poll(() => kept.log_url).toBe('syslog://siem.example:514');
  expect(kept.server_log_url).toBe('');

  // The name on reports is kept in the farm's saved look: the rest of that stays as it was.
  await page.goto('/settings?tab=shop');
  await expect(part(page, 'branding').getByRole('heading', { name: 'Name on reports' })).toBeVisible();
  await expect(part(page, 'branding').getByText('Favicon')).toBeVisible();
  await expect(part(page, 'branding').locator('input[type=file]')).toHaveCount(1);      // the favicon; the one logo is the card above
  await part(page, 'branding').getByLabel('Site name').fill('Example Prints');
  await part(page, 'branding').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => kept.appearance.branding.siteName).toBe('Example Prints');
  expect(kept.appearance.printerSections).toBeTruthy();
  expect(sent.every(([, p]) => !p.startsWith('/api/settings'))).toBe(true);
});

test("the hub's settings are saved to the hub, one at a time, and stay", async ({ page }) => {
  const { sent } = await standIn(page);
  await page.goto('/settings?tab=printing');
  const stagger = part(page, 'plate-checks').getByLabel(/Staggered start/);
  const was = await stagger.inputValue();
  await stagger.fill('7'); await stagger.blur();
  await expect.poll(() => sent.at(-1)).toEqual(['PUT', '/api/farm/settings', { stagger_minutes: 7 }]);
  await page.reload();
  await expect(stagger).toHaveValue('7');
  await stagger.fill(was); await stagger.blur();
  await expect.poll(() => sent.at(-1)?.[2]).toEqual({ stagger_minutes: Number(was) });

  await page.goto('/settings?tab=slicing');
  const pause = page.getByRole('switch', { name: 'pause slicing' });
  await expect(pause).toHaveAttribute('aria-checked', 'false');
  await pause.click();
  await expect.poll(() => sent.at(-1)).toEqual(['PUT', '/api/settings', { slice_paused: true }]);
  await page.reload();
  await expect(pause).toHaveAttribute('aria-checked', 'true');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-checked', 'false');

  await page.goto('/settings?tab=costs');
  const kg = page.getByLabel('Filament price per kg'), before = await kg.inputValue();
  await kg.fill('24.5'); await kg.blur();
  await expect.poll(() => sent.at(-1)?.[2]).toEqual({ default_material_price: 24.5 });
  await page.reload();
  await expect(kg).toHaveValue('24.5');
  // Put back, and waited for, so that the next run finds it as this one did.
  await kg.fill(before); await kg.blur();
  await expect.poll(() => sent.at(-1)?.[2]).toEqual({ default_material_price: Number(before) });
});

test('a change the hub refuses goes back to how it was', async ({ page }) => {
  await standIn(page);
  await page.route('**/api/settings', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 403, json: { detail: 'Only an admin may change this.' } }) : r.fallback()));
  await page.goto('/settings?tab=slicing');
  const pause = page.getByRole('switch', { name: 'pause slicing' });
  await pause.click();
  await expect(page.getByText('Only an admin may change this.')).toBeVisible();
  await expect(pause).toHaveAttribute('aria-checked', 'false');
});

test('one time zone for the hub: quiet hours go along with it', async ({ page }) => {
  const { sent } = await standIn(page);
  let hub = 'America/Chicago', quiet = 'America/Chicago';
  await page.route('**/api/settings', async (r) => { if (r.request().method() === 'PUT') hub = r.request().postDataJSON().timezone; await r.fulfill({ json: { timezone: hub } }); });
  await page.route('**/api/farm/settings', async (r) => { if (r.request().method() === 'PUT') quiet = r.request().postDataJSON().alert_rules.timezone; await r.fulfill({ json: { alert_rules: { timezone: quiet, events: {} }, alert_events: {}, urgent_events: [], channels: [], channels_configured: [] } }); });
  await page.goto('/settings?tab=installation');
  const box = part(page, 'time-zone').getByLabel('Time zone');
  await box.fill('Nowhere/Town'); await box.blur();
  await expect(part(page, 'time-zone')).toContainText('Pick a time zone from the list.');
  await box.fill('Europe/Berlin'); await box.blur();
  await expect.poll(() => [hub, quiet]).toEqual(['Europe/Berlin', 'Europe/Berlin']);
  await expect(page.getByTestId('quiet-zone')).toHaveCount(0);
  quiet = 'America/New_York';         // from before there was one box for both
  await page.reload();
  await expect(page.getByTestId('quiet-zone')).toContainText('Quiet hours go by America/New York.');
  await page.getByTestId('quiet-zone').getByRole('button').click();
  await expect.poll(() => quiet).toBe('Europe/Berlin');
  expect(sent.some(([, p]) => p === '/api/settings')).toBe(true);
});

test('find a setting: by its name, by a word for it, and in another part of the hub', async ({ page }, info) => {
  await standIn(page);
  await page.goto('/settings');
  const box = page.getByRole('searchbox', { name: 'Find a setting' });
  await box.fill('kwh');
  await expect(page.getByTestId('found').getByRole('link')).toHaveText([/Currency and electricity/]);
  await box.press('Enter');
  await expect(page).toHaveURL(/tab=costs#electricity$/);
  await expect(part(page, 'electricity')).toHaveClass(/marked/);
  await box.fill('breaker');
  await shot(page, info, 'settings-find');
  await page.getByTestId('found').getByRole('link', { name: /Power circuits/ }).click();
  await expect(part(page, 'power-circuits')).toBeInViewport();
  await box.fill('invite');
  await expect(page.getByTestId('found').getByRole('link').first()).toHaveAttribute('href', '/people');
  await box.fill('zzz');
  await expect(page.getByTestId('found')).toContainText('No setting of yours has "zzz" in it.');
  await box.press('Escape');
  await expect(part(page, 'power-circuits')).toBeVisible();
});

test('someone who may not change a setting does not find it either', async ({ page }) => {
  await standIn(page, 'viewer');
  await page.goto('/settings');
  await page.getByRole('searchbox', { name: 'Find a setting' }).fill('breaker');
  await expect(page.getByTestId('found')).toContainText('No setting of yours');
  await expect(page.getByText('You have view access')).toHaveCount(0);
});

test('old addresses lead to the right place', async ({ page }) => {
  await standIn(page);
  for (const [old, group, card] of [
    ['/settings?tab=general', 'Just for you', 'appearance'], ['/settings?tab=sites', 'Accounts and model sites', 'site-accounts'], ['/settings?tab=crafts', 'This installation', 'crafts'],
    ['/settings?tab=shop', 'Shop and orders', 'logo'], ['/settings#logo', 'Shop and orders', 'logo'], ['/settings#extension-keys', 'Keys and other apps', 'farm-keys'], ['/settings#crafts', 'This installation', 'crafts'],
    ['/settings?tab=printing#orca-cloud', 'Accounts and model sites', 'orca-cloud'], ['/farm?view=settings', 'Alerts', 'alert-ways'], ['/settings?tab=nonsense', 'Just for you', 'appearance']]) {
    await page.goto(old);
    await expect(groups(page).filter({ hasText: new RegExp(`^${group}$`) }), old).toHaveAttribute('aria-current', 'page');
    await expect(part(page, card), old).toBeVisible();
  }
});

test('a farm that does not answer, and a farm at another address', async ({ page }) => {
  await standIn(page, 'owner', { farm: 'away' });
  await page.goto('/settings?tab=printing');
  await expect(page.getByTestId('farm-away')).toBeVisible();
  await expect(part(page, 'plate-checks')).toBeVisible();       // the hub's own are there all the same
  await page.goto('/settings?tab=sensors');
  await expect(page.getByTestId('not-yours')).toHaveCount(0);
  await page.unrouteAll();
  await standIn(page, 'owner', { farm: 'elsewhere' });
  await page.goto('/settings?tab=printing');
  await expect(page.getByTestId('farm-elsewhere').getByRole('link')).toHaveAttribute('href', 'https://farm.example/app/settings');
});

test('on a phone the groups are a list to pick from, and nothing is wider than the screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await standIn(page);
  await page.goto('/settings');
  const pick = page.getByRole('combobox', { name: 'Settings group' });
  await expect(pick).toBeVisible();
  await expect(page.locator('.rail nav')).toBeHidden();
  for (const g of ['printing', 'slicing', 'costs', 'sensors', 'alerts', 'shop', 'accounts', 'keys', 'installation', 'you']) {
    await pick.selectOption(g);
    await expect(page).toHaveURL(new RegExp(`tab=${g}`));
    await expect(page.locator('[data-part] .ah-card').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    if (OUT) { const dir = `${OUT}/${info.project.name}`; mkdirSync(dir, { recursive: true }); await page.waitForTimeout(300); await page.screenshot({ path: `${dir}/phone-settings-${g}.png`, fullPage: true }); }
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth), g).toBeLessThanOrEqual(391);
  }
});

test('text size and the aids are shown at once, saved together, and there again next time', async ({ page }) => {
  await standIn(page);
  let prefs = null;
  await page.route('**/api/me/prefs', (r) => { prefs = r.request().postDataJSON(); return r.fulfill({ json: { saved: true, prefs } }); });
  await page.goto('/settings#appearance');
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ah-card-title')).fontSize));
  await expect(page.locator('#appearance')).toBeVisible();
  const small = await size();
  await page.getByLabel(/Text size/).fill('1.25');
  await expect.poll(size).toBeCloseTo(small * 1.25, 1);
  await page.getByLabel('Underline all links').check();
  await expect.poll(() => prefs).toEqual({ theme: 'glass-dark', reduce_transparency: 'auto', text_scale: 1.25, a11y: ['underline'], accent: '', tint: '' });
  await expect(page.locator('html')).toHaveAttribute('data-a11y-underline', 'on');
  await page.getByRole('button', { name: 'Back to 100%' }).click();
  await page.getByLabel('Underline all links').uncheck();
  await expect.poll(size).toBeCloseTo(small, 1);
});
