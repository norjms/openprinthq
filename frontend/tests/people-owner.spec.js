// People: what an owner may do is said where the role is picked, the first owner stays as they are, and any owner turns
// two-factor sign-in off for someone. At both desktop sizes. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const ALL = ['view', 'models', 'farm_queue', 'farm_control', 'inventory', 'people', 'invite'];
const CATALOG = Object.fromEntries(ALL.map((p) => [p, p]));
const person = (user_id, name, role, first_owner = false) => ({ user_id, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, username: null,
  role, perms: role === 'owner' ? ALL : ALL.slice(0, 5), custom: false, joined_at: '2026-11-01T10:00:00Z', last_login_at: '2026-12-30T09:00:00Z',
  printers: 'all', first_owner });

// Signed in as Olive, an owner added on People.
async function standIn(page, { installer = true, on = {}, off = [] } = {}) {
  await page.route('**/api/me', async (r) => {
    const me = await (await r.fetch()).json();
    await r.fulfill({ json: { ...me, two_factor: true, user: { ...me.user, user_id: 2, name: 'Olive Grant', platform_admin: false } } });
  });
  await page.route('**/api/team', (r) => r.fulfill({ json: { id: 1, slug: 'artisan-prints', name: 'Artisan Prints', personal: false, role: 'owner',
    owners_open_installer: installer, my_perms: ALL, perm_catalog: CATALOG,
    role_perms: { viewer: ['view'], member: ALL.slice(0, 5), admin: ALL.slice(0, 5), owner: ALL }, invites: [],
    members: [person(1, 'Ada Moreno', 'owner', true), person(2, 'Olive Grant', 'owner'), person(3, 'Riley Chen', 'member')] } }));
  await page.route('**/api/team/printers', (r) => r.fulfill({ json: { printers: [{ id: '1', name: 'H2D' }] } }));
  await page.route('**/api/platform/two-factor', (r) => r.fulfill({ json: { available: true, on, error: null } }));
  await page.route('**/api/platform/users/*/two-factor', (r) => {
    const id = r.request().url().split('/').at(-2);
    off.push(id); delete on[id];
    return r.fulfill({ json: { user_id: Number(id), on: false } });
  });
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

const row = (page, name) => page.getByRole('row').filter({ hasText: name }).last();
async function shot(page, info, name) {
  const dir = `${OUT}/${info.project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth > innerWidth + 1), 'the page scrolls sideways').toBe(false);
}

test('picking Owner says what that opens', async ({ page }, info) => {
  await standIn(page);
  const says = page.getByTestId('owner-can');
  await expect(says).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Roles' })).toContainText("changing the installation's own settings, updates and backups");
  await page.getByLabel('Role', { exact: true }).selectOption('owner');
  await expect(says).toContainText('make other owners. They can also change the installation itself');
  await shot(page, info, 'people_owner_invite');
  await page.getByLabel('Role', { exact: true }).selectOption('member');
  await expect(says).toHaveCount(0);
  await row(page, 'Riley Chen').getByRole('button', { name: 'Change role' }).click();
  await page.getByRole('dialog').getByLabel('Role', { exact: true }).selectOption('owner');
  await expect(says).toContainText('Only pick it for someone you trust with all of that.');
  await shot(page, info, 'people_owner_role');
});

test('nobody else changes the first owner, and any owner gets them back in without their phone', async ({ page }) => {
  const off = [];
  await standIn(page, { on: { 1: '2026-12-31T09:00:00Z', 2: '2026-12-31T09:00:00Z' }, off });
  const ada = row(page, 'Ada Moreno');
  await expect(ada.getByText('First owner')).toBeVisible();
  await expect(ada.getByRole('button', { name: /Change role|Remove/ })).toHaveCount(0);
  await expect(row(page, 'Olive Grant').getByRole('button')).toHaveCount(0);      // their own login: the page in the menu
  page.once('dialog', (d) => d.accept());
  await ada.getByRole('button', { name: 'Turn off two-factor sign-in for Ada Moreno' }).click();
  await expect(page.getByText('Two-factor sign-in is off for Ada Moreno')).toBeVisible();
  expect(off).toEqual(['1']);
});

test('a hub whose installer opens only for its first owner promises nothing more', async ({ page }) => {
  await standIn(page, { installer: false });
  await page.getByLabel('Role', { exact: true }).selectOption('owner');
  await expect(page.getByTestId('owner-can')).toContainText('An owner has every printer');
  await expect(page.getByText(/the installation/)).toHaveCount(0);
});
