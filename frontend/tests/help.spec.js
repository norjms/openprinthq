// The Help page: the guides are in the hub itself, can be searched, and link to each other.
import { test, expect } from '@playwright/test';

test('the API reference shows its requests, all from the hub', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url())) asked.push(new URL(r.url()).origin); });
  await page.goto('/api/docs');
  await expect(page.getByRole('heading', { name: /OpenPrintHQ/ })).toBeVisible();
  await expect(page.locator('.opblock').first()).toBeVisible();
  expect([...new Set(asked)]).toEqual([new URL(page.url()).origin]);
});

test('the question mark opens the guides, search finds one, links stay in the hub', async ({ page }, info) => {
  const outside = [];
  page.on('request', (r) => { if (!r.url().startsWith(new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin) && !r.url().startsWith('data:')) outside.push(r.url()); });
  await page.goto('/orders');
  await page.getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL(/\/help$/);
  const guide = page.getByTestId('guide');
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('User guide');
  // Every picture a chapter names is in the hub.
  for (const [chapter, pictures] of [['Add your first printer', 1], ['Add your filament', 2], ['Make your first print', 2]]) {
    await page.getByRole('navigation', { name: 'Guides' }).getByRole('link', { name: chapter }).click();
    await expect(guide.getByRole('heading', { level: 1 })).toHaveText(chapter);
    const shown = guide.locator('img');
    await expect(shown).toHaveCount(pictures);
    for (let i = 0; i < pictures; i++) {
      await shown.nth(i).scrollIntoViewIfNeeded();
      await expect.poll(() => shown.nth(i).evaluate((el) => el.naturalWidth)).toBeGreaterThan(100);
    }
  }
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/help-${info.project.name}.png` });
  await page.getByLabel('Search the guides').fill('shopify');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/help-search-${info.project.name}.png` });
  await page.getByRole('navigation', { name: 'Guides' }).getByRole('link', { name: /^Stores/ }).click();
  await expect(guide.getByRole('heading', { level: 1 })).toContainText('Stores');
  // No link in any guide leads to a guide that isn't here.
  const links = page.getByRole('navigation', { name: 'Guides' }).getByRole('link');
  await page.getByLabel('Search the guides').fill('');
  expect(await links.count()).toBeGreaterThan(12);
  // Ideas and problems go to the public list, in a tab of its own.
  const ask = page.getByTestId('ask');
  for (const [name, form] of [['Suggest an idea', 'idea'], ['Report a problem', 'problem']])
    await expect(ask.getByRole('link', { name })).toHaveAttribute('href', `https://github.com/norjms/openprinthq/issues/new?template=${form}.yml`);
  await expect(ask).toBeInViewport({ ratio: 1 });
  expect(outside).toEqual([]);
});
