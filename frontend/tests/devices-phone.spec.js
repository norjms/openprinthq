// Devices: everybody connects their own phone. A member picks what it may do, a viewer's phone only looks, both see their
// own phones and nobody else's, and take them off. Owners and admins see whose each one is. The hub's answers about phones
// are stood in for.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { standIn } from './farm-stand-in.js';

const OUT = process.env.SHOTS_DIR || 'test-results/screens';
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h3v3H0zM5 0h3v3H5zM0 5h3v3H0zM4 4h2v2H4z"/></svg>';

async function phones(page, choices, rows) {
  const state = { rows, asked: [], gone: [], pairing: null };
  await page.route('**/api/mobile/v1/devices**', (r) => {
    if (r.request().method() !== 'DELETE') return r.fulfill({ json: { choices, devices: state.rows } });
    const id = Number(r.request().url().split('/').at(-1));
    state.gone.push(id);
    state.rows = state.rows.filter((d) => d.id !== id);
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/mobile/v1/pairings**', (r) => {
    if (r.request().method() === 'POST') {
      const b = r.request().postDataJSON();
      state.asked.push(b);
      state.pairing = { id: 7, state: 'waiting', expires_at: new Date(Date.now() + 600000).toISOString(), access: { view: 'View only', act: 'View and act' }[b.access], days: b.days, url: 'https://hub.example/pair?code=example', qr_svg: QR };
    }
    return r.fulfill({ json: state.pairing });
  });
  return state;
}
const row = (id, name, person, mine, kind = 'phone') => ({ id, kind, name, person, mine, last_used_at: '2027-01-01T10:00:00Z', expires_at: null });
const shot = async (page, info, name) => { const dir = `${OUT}/${info.project.name}`; mkdirSync(dir, { recursive: true }); await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true }); };
const noKeys = async (page) => {
  await expect(page.getByRole('button', { name: 'Make a key to paste' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Whose' })).toHaveCount(0);
};

test('a member connects their own phone and takes it off again', async ({ page }, info) => {
  await standIn(page, 'member');
  const state = await phones(page, ['view', 'act', 'all'], [row(3, 'Pixel (QR)', 'Sam', true)]);
  await page.goto('/devices', { waitUntil: 'networkidle' });
  const card = page.locator('#phone');
  await expect(card.getByText('This connects your own phone')).toBeVisible();
  await noKeys(page);
  await expect(card.getByRole('button', { name: 'View and act' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'View only' }).click();
  await card.getByRole('button', { name: 'Show QR code' }).click();
  await expect(card.getByText('Waiting for a phone')).toBeVisible();
  expect(state.asked).toEqual([{ access: 'view', days: 90 }]);
  await shot(page, info, 'devices_phone_member');
  state.pairing = { ...state.pairing, state: 'connected', device: 'Fold' };
  state.rows = [...state.rows, row(4, 'Fold (QR)', 'Sam', true)];
  await expect(card.getByText('Fold is connected')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Fold (QR)' })).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('row').filter({ hasText: 'Pixel (QR)' }).getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Pixel (QR)' })).toHaveCount(0);
  expect(state.gone).toEqual([3]);
});

test('a viewer has nothing to choose: their phone looks', async ({ page }, info) => {
  await standIn(page, 'viewer');
  const state = await phones(page, ['view'], []);
  await page.goto('/devices', { waitUntil: 'networkidle' });
  const card = page.locator('#phone');
  await expect(card.getByText('The phone can look at everything you see, and change nothing')).toBeVisible();
  await expect(card.getByRole('button', { name: 'View and act' })).toHaveCount(0);
  await noKeys(page);
  await expect(page.getByText('Connecting a TV needs the permission to create API keys.')).toBeVisible();
  await shot(page, info, 'devices_phone_viewer');
  await card.getByRole('button', { name: 'Show QR code' }).click();
  await expect(card.getByText('Waiting for a phone')).toBeVisible();
  expect(state.asked).toEqual([{ access: 'view', days: 90 }]);
});

test('coming back from typing the password goes on with the same choice', async ({ page }) => {
  await standIn(page, 'member');
  const state = await phones(page, ['view', 'act', 'all'], []);
  await page.goto('/devices?add=phone&access=view&days=30#phone', { waitUntil: 'networkidle' });
  await expect(page.locator('#phone').getByText('Waiting for a phone')).toBeVisible();
  expect(state.asked).toEqual([{ access: 'view', days: 30 }]);
});

test('an owner sees whose each phone is', async ({ page }, info) => {
  await standIn(page, 'owner');
  await phones(page, ['view', 'act', 'all'], [row(3, 'Pixel (QR)', 'Sam Ortiz', false), row(5, 'Print room', 'Ada Moreno', true, 'tv')]);
  await page.goto('/devices', { waitUntil: 'networkidle' });
  await expect(page.getByRole('row').filter({ hasText: 'Pixel (QR)' })).toContainText('Sam Ortiz');
  await expect(page.getByRole('row').filter({ hasText: 'Print room' })).toContainText('TV, view only');
  await expect(page.getByRole('button', { name: 'Make a key to paste' })).toBeVisible();
  await shot(page, info, 'devices_phone_owner');
});

test('inside the app the page says where to go', async ({ page }) => {
  await standIn(page, 'member');
  await phones(page, [], []);
  await page.goto('/devices', { waitUntil: 'networkidle' });
  await expect(page.locator('#phone').getByText('Open this page in a browser to connect a phone')).toBeVisible();
});
