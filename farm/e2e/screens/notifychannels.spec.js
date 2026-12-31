// Farm settings, other ways to get alerts: a channel gets exactly what is ticked, can be changed later, a test says when it
// failed, and the hub's own link can't be deleted by accident. Every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';

// Under /apps/farm these cards are on the hub's Settings page (frontend/tests/settings.spec.js): run this with a build at the site root.
test.skip(BASE.startsWith('/apps/'), "the hub's Settings has these cards");

test('channels get what is ticked, and a test tells the truth', async ({ page }) => {
  const sent = [];
  let list = [{ id: 1, name: 'OpenPrintHQ', provider_type: 'webhook', enabled: true, config: { webhook_url: 'https://hub.example/hooks/openprinthq/shop' }, on_print_complete: true },
    { id: 2, name: 'Shop chat', provider_type: 'discord', enabled: true, config: { webhook_url: '********' }, on_print_failed: true, on_printer_error: true }];
  await page.route('**/engine/api/v1/notifications/**', (r) => {
    const m = r.request().method(), url = new URL(r.request().url()).pathname, body = r.request().postDataJSON?.() || null;
    if (url.endsWith('/test')) return r.fulfill({ json: { success: false, message: 'HTTP 404: Unknown Webhook' } });
    if (m === 'GET') return r.fulfill({ json: list });
    sent.push([m, url.split('/notifications/')[1], body]);
    if (m === 'POST') list = [...list, { id: 3, ...body }];
    if (m === 'PATCH') list = list.map((p) => (p.id === 2 ? { ...p, ...body } : p));
    return r.fulfill({ json: list.at(-1) });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/settings?tab=alerts`);
  const box = page.locator('.notif'), row = (name) => box.locator('.prov').filter({ hasText: name });
  await expect(row('OpenPrintHQ').getByText('This hub')).toBeVisible();
  await expect(row('OpenPrintHQ').getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(row('OpenPrintHQ').getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await row('Shop chat').getByRole('button', { name: 'Test' }).click();
  await expect(box.getByText('Shop chat did not take the test: HTTP 404: Unknown Webhook')).toBeVisible();

  await box.getByRole('button', { name: 'Add another way' }).click();
  await box.getByLabel('Name').fill('Pager');
  await box.getByLabel('Webhook URL').fill('https://discord.example/x');
  await box.getByLabel('Print complete').uncheck();
  await box.getByLabel('Print stopped').uncheck();
  await box.getByRole('button', { name: 'Add channel' }).click();
  await expect(box.getByText('Channel added.')).toBeVisible();
  const [, , added] = sent[0];
  expect(added).toMatchObject({ name: 'Pager', enabled: true, on_print_complete: false, on_print_stopped: false, on_print_failed: true, on_plate_not_empty: false, on_billing_charge_failed: false });

  await row('Shop chat').getByRole('button', { name: 'Edit' }).click();
  await expect(box.getByLabel('Printer error')).toBeChecked();
  await box.getByLabel('Printer error').uncheck();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/notify-channels.png`, fullPage: true });
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box.getByText('Channel saved.')).toBeVisible();
  expect(sent[1][0]).toBe('PATCH');
  expect(sent[1][2]).toMatchObject({ name: 'Shop chat', on_print_failed: true, on_printer_error: false, config: { webhook_url: '********' } });
});
