// Maintenance (OPHQ-361): a skipped task stays away, and the page says what skipping does.
import { test, expect } from '@playwright/test';

const SHOTS = process.env.SHOTS_DIR || '';

test('a task of a plan can be skipped, and does not come back', async ({ page }) => {
  const title = `Oil the rods ${Date.now()}`;
  const made = await page.request.post('/api/maintenance/plans', { data: { printer: 'Bench-1', title, every_days: 30, last_done_at: '2026-01-02T08:00:00' } });
  expect(made.ok()).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/farm?view=maintenance');
  const card = page.locator('.panel', { hasText: title }).filter({ has: page.getByRole('button', { name: 'Skip' }) });
  await expect(card).toBeVisible();
  page.once('dialog', (d) => { expect(d.message()).toContain('its plan counts from now'); d.accept(); });
  await card.getByRole('button', { name: 'Skip' }).click();
  await expect(card).toHaveCount(0);
  await page.request.post('/api/maintenance/sync');
  await page.reload();
  const row = page.getByRole('row', { name: new RegExp(title) }).first();
  await expect(row).toContainText('skipped');
  await expect(row).not.toContainText('due');
  await expect(card).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/maintenance-skipped.png` });
});
