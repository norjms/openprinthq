// People: printers shared by the team, narrowed per person by the owner. Someone new has none until the owner
// chooses; owners always have all. At both desktop sizes, with no page scroll and nothing cut off. The hub's answers
// are stood in for.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const PRINTERS = [{ id: '1', name: 'H2D' }, { id: '2', name: 'MK4S' }, { id: '3', name: 'Voron 2.4' }, { id: '4', name: 'X1C' }];
const ALL = ['view', 'models', 'farm_queue', 'farm_control', 'inventory', 'people'];
const CATALOG = { view: 'See everything in the team', models: 'Add and edit models, photos, files, materials and designers', inventory: 'Adjust stock and create purchase orders',
  people: "Change people's roles and permissions, remove people", farm_queue: "Send work to the print farm: add jobs, order the queue, cancel jobs that haven't started",
  farm_control: 'Control the printers: pause, stop, temperatures, Set ready, plate checks, alarms and maintenance' };

function fits() {
  const vw = innerWidth, vh = innerHeight, se = document.scrollingElement;
  const clipped = [];
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('.sr-only, #svelte-announcer, [aria-hidden="true"], svg')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const hides = (v) => v === 'hidden' || v === 'clip';
    if (cs.textOverflow !== 'ellipsis' && ((hides(cs.overflowX) && el.scrollWidth > el.clientWidth + 2) || (hides(cs.overflowY) && el.scrollHeight > el.clientHeight + 2))) clipped.push(el.tagName + '.' + el.className);
    if (r.right > vw + 1 || r.bottom > vh + 1) {
      let p = el.parentElement, boxed = false;
      while (p && p !== document.body) { const ps = getComputedStyle(p); if (ps.overflowX !== 'visible' || ps.overflowY !== 'visible' || ps.position === 'fixed') { boxed = true; break; } p = p.parentElement; }
      if (!boxed && cs.position !== 'fixed') clipped.push('outside: ' + el.tagName + '.' + el.className);
    }
  }
  return { pageScroll: se.scrollHeight > vh + 1 || se.scrollWidth > vw + 1, clipped };
}

async function standIn(page, state) {
  await page.route('**/api/team', (r) => r.fulfill({ json: {
    id: 1, slug: 'artisan-prints', name: 'Artisan Prints', personal: false, role: 'owner', my_perms: ALL,
    perm_catalog: CATALOG, role_perms: { viewer: ['view'], member: ALL.slice(0, 5), admin: ALL, owner: ALL },
    members: state.members, invites: state.invites || [] } }));
  await page.route('**/api/team/printers', (r) => r.fulfill({ json: { printers: PRINTERS } }));
  await page.route(/\/api\/team\/members\/\d+$/, async (r) => {
    const m = state.members.find((x) => x.user_id === Number(new URL(r.request().url()).pathname.split('/').pop()));
    const body = r.request().postDataJSON();
    Object.assign(m, { role: body.role, perms: body.perms || ['view'], custom: !!body.perms });
    state.calls.push(`PATCH ${m.user_id} ${JSON.stringify(body)}`);
    return r.fulfill({ json: m });
  });
  await page.route('**/api/team/members/*/printers', async (r) => {
    const id = Number(new URL(r.request().url()).pathname.split('/')[4]);
    const printers = r.request().postDataJSON().printers;
    const m = state.members.find((x) => x.user_id === id);
    m.printers = printers;
    state.calls.push(`PUT ${id} ${JSON.stringify(printers)}`);
    return r.fulfill({ json: m });
  });
}

async function check(page, info, name) {
  const dir = `${OUT}/${info.project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
  const r = await page.evaluate(fits);
  expect(r.pageScroll, 'the page scrolls').toBe(false);
  expect(r.clipped, 'cut off').toEqual([]);
}

const person = (user_id, name, role, printers) => ({ user_id, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`,
  username: null, role, perms: role === 'owner' ? ALL : ALL.slice(0, 5), custom: false, joined_at: '2026-11-01T10:00:00Z',
  last_login_at: '2026-11-12T09:00:00Z', printers });

test('the owner narrows the printers one person may use, and back to all', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const state = { calls: [], members: [person(1, 'James Norman', 'owner', 'all'), person(2, 'Riley Chen', 'member', 'all'),
    person(3, 'Sam Ortiz', 'member', ['2'])] };
  await standIn(page, state);
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('row', { name: /Riley Chen/ })).toContainText('All');
  await expect(page.getByRole('row', { name: /Sam Ortiz/ })).toContainText('1 of 4');
  await expect(page.getByRole('button', { name: 'Choose printers for James Norman' })).toHaveCount(0);
  const box = await page.locator('table.grid').first().evaluate((t) => {
    const card = t.closest('section').getBoundingClientRect(), r = t.getBoundingClientRect();
    return { table: Math.round(r.right), card: Math.round(card.right) };
  });
  expect(box.table, 'the table fits its card').toBeLessThanOrEqual(box.card);
  await expect(page.getByRole('row', { name: /Riley Chen/ }).getByRole('button', { name: 'Remove' })).toBeInViewport();
  await check(page, info, 'people_printers');

  await page.getByRole('button', { name: 'Choose printers for Riley Chen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Printers for Riley Chen' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Only the printers chosen below').check();
  await dialog.getByLabel('H2D').uncheck();
  await dialog.getByLabel('X1C').uncheck();
  await check(page, info, 'people_printers_person');
  await dialog.getByRole('button', { name: 'Save printers' }).click();
  await expect(page.getByRole('row', { name: /Riley Chen/ })).toContainText('2 of 4');

  await page.getByRole('button', { name: 'Choose printers for Sam Ortiz' }).click();
  await page.getByRole('dialog', { name: 'Printers for Sam Ortiz' }).getByLabel('All printers, including ones added later').check();
  await page.getByRole('dialog', { name: 'Printers for Sam Ortiz' }).getByRole('button', { name: 'Save printers' }).click();
  await expect(page.getByRole('row', { name: /Sam Ortiz/ })).toContainText('All');
  expect(state.calls).toEqual(['PUT 2 ["2","3"]', 'PUT 3 "all"']);
  expect(errors).toEqual([]);
});

test('someone new has no printers yet, and People says so until the owner picks some', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const state = { calls: [], members: [person(1, 'James Norman', 'owner', 'all'), person(2, 'Riley Chen', 'member', []), person(3, 'Sam Ortiz', 'member', 'all')],
    invites: [{ id: 9, email: 'alex@example.com', name: 'Alex Reyes', role: 'member', perms: null, created_at: '2026-12-20T10:00:00Z' }] };
  await standIn(page, state);
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText("Riley Chen has no printers yet")).toBeVisible();
  await expect(page.getByRole('row', { name: /Riley Chen/ })).toContainText('None yet');
  await expect(page.getByRole('row', { name: /Alex Reyes/ })).toContainText('None yet');
  await expect(page.getByText('They start with no printers')).toBeVisible();
  await check(page, info, 'people_none_yet');
  await page.getByRole('button', { name: 'Choose printers for Riley Chen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Printers for Riley Chen' });
  await expect(dialog.getByLabel('Only the printers chosen below')).toBeChecked();
  await dialog.getByLabel('MK4S').check();
  await dialog.getByRole('button', { name: 'Save printers' }).click();
  await expect(page.getByRole('row', { name: /Riley Chen/ })).toContainText('1 of 4');
  await expect(page.getByText('no printers yet')).toHaveCount(0);
  expect(state.calls).toEqual(['PUT 2 ["2"]']);
  expect(errors).toEqual([]);
});

test('someone with no printers reads why the farm is empty', async ({ page }, info) => {
  const me = await (await page.request.get('/api/me')).json();
  await page.route('**/api/me', (r) => r.fulfill({ json: { ...me, no_printers: true, perms: ['view'] } }));
  await page.route('**/api/farm', (r) => r.fulfill({ json: { kind: 'openprinthq', farm_label: 'OpenPrintHQ', capabilities: [], printers: [], queue: [], checks: [], history: [], recent_checks: [], blocked: 0 } }));
  await page.goto('/farm?view=printers', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText('You have no printers yet. An owner picks them for you on the People page.')).toBeVisible();
  await check(page, info, 'farm_no_printers');
});

test('what each person may do on the print farm is plain to see and to change', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const state = { calls: [], members: [person(1, 'James Norman', 'owner', 'all'), person(2, 'Riley Chen', 'member', 'all'),
    { ...person(3, 'Sam Ortiz', 'viewer', 'all'), perms: ['view'] }, { ...person(4, 'Alex Reyes', 'viewer', ['2']), perms: ['view', 'farm_queue'], custom: true }] };
  await standIn(page, state);
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const farm = (name) => page.getByRole('row', { name }).getByRole('cell').nth(2);
  await expect(farm(/James Norman/)).toHaveText('Watch, queue, control');
  await expect(farm(/Riley Chen/)).toHaveText('Watch, queue, control');
  await expect(farm(/Sam Ortiz/)).toHaveText('Watch');
  await expect(farm(/Alex Reyes/)).toHaveText('Watch, queue');
  await check(page, info, 'people_farm');

  await page.getByRole('row', { name: /Riley Chen/ }).getByRole('button', { name: 'Change role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Role and permissions' });
  await dialog.getByLabel("Choose permissions instead of the role's defaults").check();
  const group = dialog.getByRole('group', { name: 'Print farm' });
  await expect(group.getByRole('checkbox')).toHaveCount(3);
  await expect(group.getByLabel(/Watch:/)).toBeDisabled();
  await expect(group.getByLabel(/Watch:/)).toBeChecked();
  await group.getByLabel(/Control:/).uncheck();
  await check(page, info, 'people_farm_person');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(farm(/Riley Chen/)).toHaveText('Watch, queue');
  expect(state.calls).toEqual(['PATCH 2 {"role":"member","perms":["view","models","inventory","farm_queue"]}']);
  expect(errors).toEqual([]);
});

// The hub asks for the password first when it was typed a while ago (403 with Sign-In-Again). "Sign in again" leaves
// the page; coming back loads it afresh.
async function asksOnce(page, url, method) {
  let asked = false;
  await page.route(url, async (r) => {
    if (r.request().method() !== method || asked) return r.fallback();
    asked = true;
    return r.fulfill({ status: 403, headers: { 'Sign-In-Again': '1' }, json: { detail: 'Sign in again to go on.' } });
  });
  await page.route('**/auth/login?again=1**', (r) => r.fulfill({ status: 302, headers: { location: new URL(r.request().url()).searchParams.get('next') } }));
}

test('an invite is still filled in after the password was asked again', async ({ page }, info) => {
  const state = { calls: [], members: [person(1, 'James Norman', 'owner', 'all'), person(2, 'Riley Chen', 'member', 'all')] };
  await standIn(page, state);
  const sent = [];
  await page.route('**/api/team/invites', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { link: 'https://hub.example/invite/abc', emailed: false, account: 'invited', signup_url: 'https://hub.example/account/password/x' } }); });
  await asksOnce(page, '**/api/team/invites', 'POST');
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.getByLabel('Email', { exact: true }).fill('alex@example.com');
  await page.getByLabel('Name (optional)').fill('Alex Reyes');
  await page.getByLabel('Role', { exact: true }).selectOption('member');
  await page.getByLabel("Choose permissions instead of the role's defaults").check();
  await page.getByLabel(/Control:/).uncheck();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByText('What you typed is still here.')).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('alex@example.com');
  await expect(page.getByLabel('Name (optional)')).toHaveValue('Alex Reyes');
  await expect(page.getByLabel(/Control:/)).not.toBeChecked();
  expect(sent).toEqual([]);
  await check(page, info, 'people_invite_still_here');
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText('Send them this link')).toBeVisible();
  expect(sent).toEqual([{ email: 'alex@example.com', name: 'Alex Reyes', role: 'member', perms: ['view', 'models', 'inventory', 'farm_queue'] }]);
  // Sent, so the next visit starts empty.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('');
});

test('a role and the printers someone gets are still chosen after the password was asked again', async ({ page }) => {
  const state = { calls: [], members: [person(1, 'James Norman', 'owner', 'all'), person(2, 'Riley Chen', 'member', [])] };
  await standIn(page, state);
  await asksOnce(page, /\/api\/team\/members\/2$/, 'PATCH');
  await page.goto('/people', { waitUntil: 'networkidle' });
  await page.getByRole('row', { name: /Riley Chen/ }).getByRole('button', { name: 'Change role' }).click();
  let dialog = page.getByRole('dialog', { name: 'Role and permissions' });
  await dialog.getByLabel('Role', { exact: true }).selectOption('viewer');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(dialog.getByLabel('Role', { exact: true })).toHaveValue('viewer');
  expect(state.calls).toEqual([]);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.calls).toEqual(['PATCH 2 {"role":"viewer","reset_perms":true}']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await standIn(page, state);
  await asksOnce(page, '**/api/team/members/2/printers', 'PUT');
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Choose printers for Riley Chen' }).click();
  dialog = page.getByRole('dialog', { name: 'Printers for Riley Chen' });
  await dialog.getByLabel('MK4S').check();
  await dialog.getByRole('button', { name: 'Save printers' }).click();
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(dialog.getByLabel('MK4S')).toBeChecked();
  await dialog.getByRole('button', { name: 'Save printers' }).click();
  await expect(page.getByRole('row', { name: /Riley Chen/ })).toContainText('1 of 4');
  expect(state.calls.slice(1)).toEqual(['PUT 2 ["2"]']);
});
