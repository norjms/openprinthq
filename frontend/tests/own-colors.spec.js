// A person's own accent and background color: live while they pick, saved when they have, there before the first paint,
// on the other open pages too, and gone without a trace at "Reset to default".
import { test, expect } from '@playwright/test';

const value = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const own = (page) => page.evaluate(() => [...document.documentElement.style].filter((n) => n.startsWith('--ah-')));
const saved = (page) => page.evaluate(async () => (await (await fetch('/api/me')).json()).prefs);
const card = (page, name) => page.locator('#appearance').getByRole('group', { name, exact: true });

// What this hub saved is put in the test's hands: the run's person is the same for every test, and has none to keep.
async function withPrefs(page) {
  const kept = { theme: 'glass-dark', reduce_transparency: 'auto' }, puts = [];
  await page.route('**/api/me', async (r) => { const res = await r.fetch(); await r.fulfill({ json: { ...(await res.json()), prefs: { ...kept } } }); });
  await page.route('**/api/me/prefs', (r) => { const b = r.request().postDataJSON(); puts.push(b); Object.assign(kept, b); return r.fulfill({ json: { saved: true, prefs: kept } }); });
  return { kept, puts };
}

test('a preset shows at once, is saved, and is there before the next page draws', async ({ page }) => {
  const { kept } = await withPrefs(page);
  await page.goto('/settings?tab=you');
  await expect(card(page, 'Accent')).toBeVisible();
  expect(await own(page)).toEqual([]);
  await expect(card(page, 'Accent').getByRole('button', { name: 'Reset to default' })).toBeDisabled();
  await card(page, 'Accent').getByRole('button', { name: 'Violet' }).click();
  await card(page, 'Background').getByRole('button', { name: 'Wine' }).click();
  expect(await value(page, '--ah-accent-fill')).toBe('#7c3aed');
  await expect(card(page, 'Accent')).toContainText('lighter version');
  await expect.poll(() => [kept.accent, kept.tint]).toEqual(['#7c3aed', '#b0304a']);
  const red = await value(page, '--ah-page-top');
  // The next page: read when its <head> is done, before the app's own code has run.
  await page.addInitScript(() => document.addEventListener('readystatechange', () => { window.__first ??= document.documentElement.style.getPropertyValue('--ah-page-top'); }));
  await page.goto('/orders');
  expect(await page.evaluate(() => window.__first)).toBe(red);
  await page.goto('/settings?tab=you');
  await expect(card(page, 'Accent').getByRole('button', { name: 'Violet' })).toHaveAttribute('aria-pressed', 'true');
  for (const c of ['Accent', 'Background']) await card(page, c).getByRole('button', { name: 'Reset to default' }).click();
  expect(await own(page)).toEqual([]);
  await expect.poll(() => [kept.accent, kept.tint]).toEqual(['', '']);
  expect(await page.evaluate(() => localStorage.getItem('ophq.colors'))).toBeNull();
});

test('a color of their own: live while it is picked, saved once at the end', async ({ page, context }) => {
  const { puts } = await withPrefs(page);
  await page.goto('/settings?tab=you');
  const other = await context.newPage();
  await withPrefs(other);
  await other.goto('/orders');
  await other.waitForLoadState('networkidle');
  const picker = card(page, 'Accent').getByLabel('Accent, your own color');
  const drag = (v, type) => picker.evaluate((el, [x, t]) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, x); el.dispatchEvent(new Event(t, { bubbles: true })); }, [v, type]);
  for (const v of ['#ff0000', '#ffaa00', '#ffff00']) { await drag(v, 'input'); expect(await value(page, '--ah-accent-fill')).toBe(v); }
  expect(puts).toEqual([]);
  await drag('#ffff00', 'change');
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].accent).toBe('#ffff00');
  await expect.poll(() => value(other, '--ah-accent-fill')).toBe('#ffff00');
});

test('the focus ring, solid cards, text size and the aids go with any color', async ({ page }) => {
  const { kept } = await withPrefs(page);
  Object.assign(kept, { accent: '#000000', tint: '#ffff00', reduce_transparency: 'on', text_scale: 1.3, a11y: ['focus', 'targets'] });
  await page.goto('/settings?tab=you');
  await expect.poll(() => value(page, '--ah-accent-fill')).toBe('#000000');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-transparency', 'off');
  await expect(html).toHaveAttribute('data-a11y-focus', 'strong');
  expect(await value(page, '--ah-glass')).toBe(await value(page, '--ah-solid-panel'));
  expect(await value(page, '--ah-focus')).toContain(await value(page, '--ah-accent'));
  expect(await value(page, '--ophq-text-scale')).toBe('1.3');
  for (const [n, v] of [['--ah-success', '#9be28f'], ['--ah-attention', '#ffb38a'], ['--ah-failure', '#e66767']]) expect(await value(page, n)).toBe(v);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});

test('the hub really saves them, and refuses what is not a color', async ({ page }) => {
  await page.goto('/orders');
  const put = (b) => page.evaluate(async (x) => { const r = await fetch('/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(x) }); return [r.status, await r.json()]; }, b);
  expect((await put({ accent: 'red' }))[0]).toBe(422);
  const [status, body] = await put({ accent: '#7c3aed' });
  expect(status).toBe(200);
  if (body.saved) { expect((await saved(page)).accent).toBe('#7c3aed'); await put({ accent: '' }); }
});
