// People, Whole hub: who has two-factor sign-in on, and an owner turning it off for someone who lost their phone, at both
// desktop sizes. And the menu's way to the page where a person sets up their own. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const TEAM = [{ id: 1, slug: 'artisan-prints', name: 'Artisan Prints', personal: false, members: 3, models: 212, source_dirs: {}, storage_prefix: '', created_at: '2026-10-01T10:00:00Z' }];
const USERS = [
  { id: 1, name: 'Ada Moreno', email: 'ada@example.com', platform_admin: true, teams: [{ team_id: 1, role: 'owner' }], last_login_at: '2026-12-30T09:00:00Z' },
  { id: 2, name: 'Riley Chen', email: 'riley@example.com', platform_admin: false, teams: [{ team_id: 1, role: 'admin' }], last_login_at: '2026-12-29T16:20:00Z' },
  { id: 3, name: 'Sam Ortiz', email: 'sam@example.com', platform_admin: false, teams: [{ team_id: 1, role: 'member' }], last_login_at: null }
];

async function standIn(page, state) {
  await page.route('**/api/me', async (r) => {
    const me = await (await r.fetch()).json();
    await r.fulfill({ json: { ...me, two_factor: state.available, user: { ...me.user, user_id: 1, name: 'Ada Moreno', platform_admin: true } } });
  });
  await page.route('**/api/platform/teams', (r) => r.fulfill({ json: { teams: TEAM, source_root: '' } }));
  await page.route('**/api/platform/users', (r) => r.fulfill({ json: USERS }));
  await page.route('**/api/platform/invites', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/platform/two-factor', (r) => r.fulfill({ json: { available: state.available, on: state.on, error: state.error || null } }));
  await page.route('**/api/platform/users/*/two-factor', (r) => {
    const id = r.request().url().split('/').at(-2);
    state.off.push([r.request().method(), id]);
    delete state.on[id];
    return r.fulfill({ json: { user_id: Number(id), on: false } });
  });
}

const row = (page, name) => page.getByRole('row').filter({ hasText: name }).last();

test('the owner sees who has two-factor sign-in on and turns it off for someone', async ({ page }, info) => {
  const state = { available: true, on: { 1: '2026-12-30T09:00:00Z', 2: '2026-12-31T09:00:00Z' }, off: [] };
  await standIn(page, state);
  await page.goto('/people?view=hub', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('columnheader', { name: 'Two-factor sign-in' })).toBeVisible();
  const off = (name) => page.getByRole('button', { name: `Turn off two-factor sign-in for ${name}` });
  await expect(off('Riley Chen')).toBeVisible();
  await expect(off('Ada Moreno')).toHaveCount(0);          // their own is on the page in the menu
  await expect(off('Sam Ortiz')).toHaveCount(0);
  await expect(row(page, 'Sam Ortiz').getByText('Off', { exact: true })).toBeVisible();
  const dir = `${OUT}/${info.project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/people_two_factor.png` });
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth > innerWidth + 1), 'the page scrolls sideways').toBe(false);

  page.once('dialog', (d) => d.dismiss());
  await off('Riley Chen').click();
  expect(state.off).toEqual([]);
  page.once('dialog', (d) => d.accept());
  await off('Riley Chen').click();
  await expect(page.getByText('Two-factor sign-in is off for Riley Chen')).toBeVisible();
  await expect(off('Riley Chen')).toHaveCount(0);
  expect(state.off).toEqual([['DELETE', '2']]);

  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Two-factor sign-in' })).toHaveAttribute('href', '/account/two-factor');
});

test('a hub whose sign-in does not have it shows nothing of it', async ({ page }) => {
  await standIn(page, { available: false, on: {}, off: [] });
  await page.goto('/people?view=hub', { waitUntil: 'networkidle' });
  await expect(page.getByRole('columnheader', { name: 'Last sign-in' })).toBeVisible();
  await expect(page.getByText('Two-factor sign-in')).toHaveCount(0);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Change password' })).toBeVisible();
  await expect(page.getByText('Two-factor sign-in')).toHaveCount(0);
});
