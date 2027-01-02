// Crafts (docs/crafts.md): Settings, Crafts turns an optional craft on and off for the whole hub, and the
// sidebar follows at once. The test puts the crafts back as it found them (all off).
import { test, expect } from '@playwright/test';

const groups = (page) => page.locator('.ah-sidebar__nav .ah-group-label');

test('Settings, Crafts turns Laser Crafting on and off and the sidebar follows', async ({ page }) => {
  await page.goto('/settings?tab=installation', { waitUntil: 'networkidle' });
  await expect(page.getByText('Always on', { exact: true })).toBeVisible();
  const laser = page.getByRole('switch', { name: 'Laser Crafting' });
  await expect(laser).toHaveAttribute('aria-checked', 'false');
  await expect(groups(page)).not.toContainText(['Laser Crafting']);

  await laser.click();
  await expect(laser).toHaveAttribute('aria-checked', 'true');
  await expect(groups(page).filter({ hasText: /^Laser Crafting$/ })).toHaveCount(1);

  // This hub has no OpenPrintHQ Laser app behind /apps/laser: the overview says so.
  await page.goto('/crafts/laser', { waitUntil: 'networkidle' });
  await expect(page.getByText('The laser tools are not installed on this hub')).toBeVisible();
  await expect(page.locator('.ah-sidebar__nav a.ah-nav', { hasText: /^Laser overview$/ })).toBeVisible();
  await expect(page.locator('.ah-sidebar__nav a.ah-nav', { hasText: /^Convert files$/ })).toHaveCount(0);

  await page.goto('/settings?tab=installation', { waitUntil: 'networkidle' });
  await page.getByRole('switch', { name: 'Laser Crafting' }).click();
  await expect(page.getByRole('switch', { name: 'Laser Crafting' })).toHaveAttribute('aria-checked', 'false');
  await expect(groups(page).filter({ hasText: /^Laser Crafting$/ })).toHaveCount(0);
});

test('the shop logo card is on Settings, Shop and orders', async ({ page }) => {
  await page.goto('/settings?tab=shop', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: "Your shop's logo" })).toBeVisible();
  await expect(page.getByText('No logo yet')).toBeVisible();
  await expect(page.getByText('Upload a logo')).toBeVisible();
});

test('a craft that is off says so on its page', async ({ page }) => {
  await page.goto('/crafts/sublimation', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Sublimation', level: 2 })).toBeVisible();
  await expect(page.getByText('This craft is off')).toBeVisible();
  // It has no tools yet, so Settings doesn't offer it and the page doesn't send anyone there.
  await expect(page.getByText('Turn it on in')).toHaveCount(0);
  await page.goto('/settings?tab=installation', { waitUntil: 'networkidle' });
  await expect(page.getByRole('switch', { name: 'Graphic Art' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Sublimation' })).toHaveCount(0);
});

test('Graphic Art names the desktop app that is in its menu, and says so when there is none', async ({ page }) => {
  await page.goto('/crafts/graphic-art', { waitUntil: 'networkidle' });
  await expect(page.getByText('There is nothing to set up yet')).toBeVisible();
  const nav = await (await page.request.get('/api/nav/v1')).json();
  nav.groups.push({ label: 'Graphic Art', craft: 'graphic_art', items: [{ id: 'graphic-art', label: 'Graphic Art tools', href: '/crafts/graphic-art', icon: 'palette', app: 'hub' }, { id: 'app-eufymake', label: 'eufyMake Studio', href: '/open/eufymake', icon: 'tv', app: 'hub', frame: '/apps/eufymake/' }] });
  await page.route('**/api/nav/v1', (r) => r.fulfill({ json: nav }));
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: 'Open eufyMake Studio' })).toHaveAttribute('href', '/open/eufymake');
  await expect(page.getByText('There is nothing to set up yet')).toHaveCount(0);
});
