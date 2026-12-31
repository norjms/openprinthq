// Sync health on a throwaway hub: why a job failed is a sentence, and the program's own words wait under Details.
import { expect, test } from '@playwright/test';

const JOBS = [
  { id: 903, kind: 'inventory.refresh_spools', ref: 'refresh:spools', state: 'queued', attempts: 2, created_at: '2026-12-31T09:00:00Z', error: 'ApiError: openprinthq: 503 {"detail":"Spoolman server is not reachable"}\nTraceback (most recent call last):\n  File "jobs.py"' },
  { id: 902, kind: 'inventory.refresh_spools', ref: 'refresh:spools', state: 'running', attempts: 1, created_at: '2026-12-31T08:00:00Z', result: null, error: null },
  { id: 901, kind: 'inventory.refresh_spools', ref: 'refresh:spools', state: 'done', attempts: 1, created_at: '2026-12-31T07:00:00Z', result: { spools: 4 }, error: null },
];

test('a job says why it failed in words', async ({ page }) => {
  await page.route('**/api/jobs*', (r) => r.fulfill({ json: JOBS }));
  await page.goto('/sync');
  await page.getByRole('cell', { name: '903', exact: true }).click();
  await expect(page.getByText('The print farm: Spoolman server is not reachable. The hub tries again by itself.')).toBeVisible();
  await expect(page.getByText('Traceback')).toBeHidden();
  await page.getByText('Details').click();
  await expect(page.getByText('Traceback')).toBeVisible();
  await page.getByRole('cell', { name: '902', exact: true }).click();
  await expect(page.getByText('Nothing to say yet.')).toBeVisible();
  await page.getByRole('cell', { name: '901', exact: true }).click();
  await expect(page.getByText('"spools": 4')).toBeVisible();
});

test('nothing is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/sync');
  await expect(page.getByRole('button', { name: /Set up connected apps/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393);
});
