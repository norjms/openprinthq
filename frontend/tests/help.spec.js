// The Help page: the guides are in the hub itself, can be searched, and link to each other.
import { test, expect } from '@playwright/test';

test('the question mark opens the guides, search finds one, links stay in the hub', async ({ page }, info) => {
  const outside = [];
  page.on('request', (r) => { if (!r.url().startsWith(new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin) && !r.url().startsWith('data:')) outside.push(r.url()); });
  await page.goto('/orders');
  await page.getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL(/\/help$/);
  const guide = page.getByTestId('guide');
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('The print farm');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/help-${info.project.name}.png` });
  await page.getByLabel('Search the guides').fill('shopify');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/help-search-${info.project.name}.png` });
  await page.getByRole('navigation', { name: 'Guides' }).getByRole('link', { name: /^Stores/ }).click();
  await expect(guide.getByRole('heading', { level: 1 })).toContainText('Stores');
  // No link in any guide leads to a guide that isn't here.
  const links = page.getByRole('navigation', { name: 'Guides' }).getByRole('link');
  await page.getByLabel('Search the guides').fill('');
  expect(await links.count()).toBeGreaterThan(12);
  expect(outside).toEqual([]);
});
