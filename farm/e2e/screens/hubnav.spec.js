// The farm draws the hub's sidebar: from the hub's GET /api/nav/v1 when the hub
// answers, from its built-in copy when it does not. Farm pages link inside the
// farm (under the base path); hub pages link to the hub's root.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';
import { files } from './fixtures.mjs';

const BASE = process.env.BASE_PATH || '';
const port = Number(process.env.SCREENS_PORT || 4173);
const NO_HUB = `http://127.0.0.1:${port}${BASE}`;
const WITH_HUB = `http://127.0.0.1:${port + 1}${BASE}`;

const GROUPS = {
  Print: ['Farm overview', 'Printers', 'Cameras', 'Print queue', 'Filament', 'Slicing'],
  Farm: ['Files', 'Slicer', 'Projects', 'Statistics', 'Print reports', 'Timelapses', 'Farm settings'],
  Library: ['Models', 'Add model', 'Find models', 'Licenses'],
  Shop: ['Orders', 'Quotes', 'Inventory', 'Shopping list', 'Reports'],
  Admin: ['Sync health', 'People', 'Connections', 'Devices', 'Settings']
};

// With a hub, Files is a tab of Models, Slicer a tab of Slicing, and the settings are the hub's; a farm on its own keeps them in its sidebar.
const WITH = { ...GROUPS, Farm: GROUPS.Farm.filter((l) => !['Files', 'Slicer', 'Farm settings'].includes(l)) };

async function sidebar(page) {
  return page.locator('.ah-sidebar__nav').evaluate((nav) => {
    const out = [];
    for (const el of nav.children) {
      if (el.classList.contains('ah-group-label')) out.push({ label: el.textContent.trim(), items: [] });
      else if (el.matches('a.ah-nav')) {
        const c = el.cloneNode(true);
        c.querySelectorAll('.ah-badge').forEach((b) => b.remove());
        out.at(-1).items.push({ label: c.textContent.trim(), href: el.getAttribute('href'), current: el.getAttribute('aria-current') === 'page' });
      }
    }
    return out;
  });
}

for (const [name, origin] of [['the hub unreachable', NO_HUB], ['the hub answering', WITH_HUB]]) {
  test.describe(`with ${name}`, () => {
    test('the sidebar is the hub\'s, with the Farm group after Print', async ({ page }) => {
      await page.goto(origin + '/app/printers', { waitUntil: 'networkidle' });
      const want = origin === WITH_HUB ? WITH : GROUPS;
      const groups = await sidebar(page);
      expect(groups.map((g) => g.label)).toEqual(Object.keys(want));
      for (const g of groups) expect(g.items.map((i) => i.label), g.label).toEqual(want[g.label]);
    });

    test('farm pages stay in the farm and hub pages go to the hub', async ({ page }) => {
      await page.goto(origin + '/app/printers', { waitUntil: 'networkidle' });
      const items = (await sidebar(page)).flatMap((g) => g.items);
      const href = (l) => items.find((i) => i.label === l).href;
      expect(href('Printers')).toBe(BASE + '/app/printers');
      expect(href('Cameras')).toBe('/farm?view=cameras');   // the hub's Cameras page; the farm has none
      expect(href('Print queue')).toBe(BASE + '/app/queue');
      expect(href('Filament')).toBe(BASE + '/app/filament');
      expect(href('Timelapses')).toBe(BASE + '/app/timelapses');
      if (origin === NO_HUB) {
        expect(href('Files')).toBe(BASE + '/app/files');
        expect(href('Slicer')).toBe(BASE + '/app/slicer');
        expect(href('Farm settings')).toBe(BASE + '/app/settings');
      }
      expect(href('Projects')).toBe(BASE + '/app/projects');
      expect(href('Statistics')).toBe(BASE + '/app/statistics');
      expect(href('Print reports')).toBe(BASE + '/app/reports');
      expect(href('Farm overview')).toBe('/farm');
      expect(href('Orders')).toBe('/orders');
      expect(href('Settings')).toBe('/settings');
      expect(items.filter((i) => i.current).map((i) => i.label)).toEqual(['Printers']);
      await expect(page.locator('.ah-header__crumbs')).toHaveText(/Print\s*\/\s*Printers/);
    });

    test('a farm item opens inside the farm', async ({ page }) => {
      await page.goto(origin + '/app/printers', { waitUntil: 'networkidle' });
      await page.locator('a.ah-nav', { hasText: 'Timelapses' }).click();
      await expect(page).toHaveURL(origin + '/app/timelapses');
      await expect(page.locator('h1')).toHaveText('Timelapses');
      await expect(page.locator('a.ah-nav[aria-current="page"]')).toHaveText(/Timelapses/);
    });
  });
}

test('the hub names the installation and counts for its badges', async ({ page }) => {
  await page.goto(WITH_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await expect(page.locator('.inst')).toHaveText('Artisan Prints');
  await expect(page.locator('a.ah-nav', { hasText: 'Orders' }).locator('.ah-badge')).toHaveText('3');
  await expect(page.locator('a.ah-nav', { hasText: 'Printers' }).locator('.ah-badge')).toHaveText('4');
});

test("with a hub the account menu leads to its one Settings, and the farm's old settings addresses do too", async ({ page }) => {
  await page.goto(WITH_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Account menu/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  if (!BASE.startsWith('/apps/')) return;
  for (const [old, to] of [['/app/settings', 'printing'], ['/app/settings?tab=sensors', 'sensors'], ['/app/settings?tab=system', 'installation'], ['/app/settings?tab=admin', 'installation'], ['/app/instances', 'installation']]) {
    const r = await page.request.get(WITH_HUB + old, { maxRedirects: 0 });
    expect([r.status(), r.headers().location], old).toEqual([307, `/settings?tab=${to}`]);
  }
});

test('without the hub the header falls back to OpenPrintHQ', async ({ page }) => {
  await page.goto(NO_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await expect(page.locator('.inst')).toHaveText('OpenPrintHQ');
  await expect(page.locator('a.ah-nav', { hasText: 'Orders' }).locator('.ah-badge')).toHaveCount(0);
});

test('the hub\'s fallback copy matches the hub\'s list, and Timelapses is listed once', async ({ page }) => {
  await page.goto(NO_HUB + '/app/timelapses', { waitUntil: 'networkidle' });
  const items = (await sidebar(page)).flatMap((g) => g.items.map((i) => i.label));
  expect(items.filter((l) => l === 'Timelapses')).toHaveLength(1);
  await expect(page.locator('.ah-header__crumbs')).toHaveText(/Farm\s*\/\s*Timelapses/);
});

test('a farm page in the Farm group is current there', async ({ page }) => {
  await page.goto(NO_HUB + '/app/files', { waitUntil: 'networkidle' });
  await expect(page.locator('a.ah-nav[aria-current="page"]')).toHaveText(/Files/);
  await page.keyboard.press('Control+k');
  await page.locator('#jt-q').fill('Files');
  await expect(page.locator('.jt-list .jt-label').filter({ hasText: /^Files$/ }), 'the palette lists Files once').toHaveCount(1);
});

test('farm pages outside the sidebar are in the jump-to palette', async ({ page }) => {
  await page.goto(NO_HUB + '/app/printers', { waitUntil: 'networkidle' });
  await page.keyboard.press('Control+k');
  await page.locator('#jt-q').fill('statis');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(NO_HUB + '/app/statistics');
  await expect(page.locator('.ah-header__crumbs')).toHaveText(/Farm\s*\/\s*Statistics/);
});

// The files as the engine lists them (no display name), for a farm without the tenant library's own container.
const noLibrary = async (page) => {
  await page.route('**/api/library-status', (r) => r.fulfill({ json: { available: false } }));
  await page.route('**/engine/api/v1/library/files?*', (r) => r.fulfill({ json: files.map(({ name, ...f }) => f) }));
};

test('with a hub, the files are the Loose files tab of Models', async ({ page }) => {
  await noLibrary(page);
  await page.goto(WITH_HUB + '/app/files', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveText('Models');
  await expect(page.locator('.ah-header__crumbs')).toHaveText(/Library\s*\/\s*Models/);
  await expect(page.locator('a.ah-nav[aria-current="page"]')).toHaveText(/Models/);
  const tabs = page.getByRole('navigation', { name: 'Models and files' });
  await expect(tabs.locator('a')).toHaveAttribute('href', '/');
  await expect(tabs.locator('[aria-current="page"]')).toHaveText('Loose files (9)');
  // The file that belongs to a model shows only when asked for, with a link to its model and nothing to make of it.
  await expect(page.locator('.list .row:not(.head)')).toHaveCount(9);
  await page.getByLabel(/Files of my models/).check();
  await expect(page.locator('.list .row:not(.head)')).toHaveCount(10);
  const owned = page.locator('.list .row', { hasText: 'gear_housing' });
  await expect(owned.locator('small a')).toHaveAttribute('href', '/models/7');
  await owned.getByRole('button', { name: /^More for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Preview' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Make it a model' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sliced', exact: true }).click();
  await expect(page.locator('.what > .open')).toHaveText(['cable_winder.gcode', 'ribbed_planter.gcode']);
});

test('one press makes a loose file a model, and several make one', async ({ page }) => {
  await noLibrary(page);
  const asked = [];
  await page.route('**/api/farm/files/make-model', async (r) => { asked.push(r.request().postDataJSON()); await r.fulfill({ json: { model_id: 42 } }); });
  await page.route('**/models/42', (r) => r.fulfill({ contentType: 'text/html', body: 'the model' }));
  const open = () => page.goto(WITH_HUB + '/app/files', { waitUntil: 'networkidle' });
  await open();
  await page.getByRole('button', { name: 'More for phone_stand.stl' }).click();
  await page.getByRole('menuitem', { name: 'Make it a model' }).click();
  await expect(page).toHaveURL(/\/models\/42$/);
  await open();
  page.on('dialog', (d) => d.accept('Desk set'));
  await page.getByLabel('Select phone_stand.stl').check();
  await page.getByLabel('Select desk_caddy.3mf').check();
  await page.getByRole('button', { name: 'Make one model from 2 files' }).click();
  await expect(page).toHaveURL(/\/models\/42$/);
  expect(asked[0].file_ids).toEqual([107]);
  expect(asked[1]).toEqual({ file_ids: [103, 107], name: 'Desk set' });
});

test('with a hub, the slicer is the Settings tab of Slicing', async ({ page }) => {
  await page.goto(WITH_HUB + '/app/slicer', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveText('Slicing');
  await expect(page.locator('a.ah-nav[aria-current="page"]')).toHaveText(/Slicing/);
  const tabs = page.getByRole('navigation', { name: 'Slicing' });
  await expect(tabs.locator('a')).toHaveText(['Review', 'All models', 'Problems', 'Printer profiles']);
  await expect(tabs.locator('a').last()).toHaveAttribute('href', '/slicing?tab=printers');
  await expect(tabs.locator('[aria-current="page"]')).toHaveText('Settings');
});

test('without a hub, Files and Slicer are pages of their own', async ({ page }) => {
  await noLibrary(page);
  await page.goto(NO_HUB + '/app/files', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveText('Files');
  await expect(page.locator('.list .row:not(.head)')).toHaveCount(10);
  await expect(page.locator('.hubtabs')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Make it a model' })).toHaveCount(0);
  await page.goto(NO_HUB + '/app/slicer', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveText('Slicer');
  await expect(page.locator('.hubtabs')).toHaveCount(0);
  // Another slicer can send to the queue, or to one printer, which has an address of its own.
  await page.getByText('Other slicers: PrusaSlicer, SuperSlicer and more').click();
  const address = await page.getByTestId('print-host').textContent();
  await page.getByTestId('print-host-printer').selectOption({ index: 1 });
  await expect(page.getByTestId('print-host')).toHaveText(new RegExp('^' + address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/p/\\d+$'));
});
