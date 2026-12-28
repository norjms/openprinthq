// The badges take the color of the worst open alert, messages never cover a button, and on a phone the timeline
// runs down the page. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';

const H = 3600000, now = Date.now(), at = (h) => new Date(now + h * H).toISOString();
const TIMELINE = { now: at(0), until: at(24), turnaround_minutes: 12, orders: [], unscheduled: [], lanes: [
  { printer: 'H2D', online: true, state: 'printing', bars: [{ job: 1, name: 'Gear housing', start: at(0), end: at(6), status: 'printing', orders: ['1001'], estimated: true },
    { job: 2, name: 'Bracket', start: at(6.2), end: at(9), status: 'queued', orders: [], estimated: true }] },
  { printer: 'Voron', online: true, state: 'idle', bars: [{ job: 3, name: 'Planter', start: at(1), end: at(3), status: 'queued', orders: [], estimated: false }] },
  { printer: 'P1S', online: false, state: '', bars: [] }] };

const withStats = (page, more) => page.route('**/api/stats', async (r) => {
  const res = await r.fetch(); await r.fulfill({ json: { ...(await res.json()), ...more } });
});

for (const [urgent, tone] of [[0, 'warn'], [1, 'bad']]) {
  test(`the bell is ${tone} with ${urgent} urgent alerts`, async ({ page }) => {
    await withStats(page, { alerts_open: 3, alerts_urgent: urgent });
    await page.goto('/orders');
    const badge = page.getByRole('button', { name: 'Notifications' }).locator('.ah-badge');
    await expect(badge).toHaveClass(new RegExp(`ah-badge--${tone}`));
  });
}

test('a message shows at the top and lets clicks through', async ({ page }) => {
  await page.route('**/api/farm/timeline', (r) => r.fulfill({ status: 500, json: { detail: 'x' } }));
  await page.goto('/orders');
  const box = page.locator('.ah-toasts');
  expect(await box.evaluate((el) => [getComputedStyle(el).pointerEvents, getComputedStyle(el).top])).toEqual(['none', '12px']);
});

test('the timeline runs down on a phone and sideways on a desk', async ({ page }, info) => {
  await page.route('**/api/farm/timeline', (r) => r.fulfill({ json: TIMELINE }));
  await page.goto('/farm?view=timeline');
  await expect(page.getByText('H2D').first()).toBeVisible();
  await expect(page.getByTestId('timeline-down')).toHaveCount(0);
  await page.setViewportSize({ width: 412, height: 900 });
  const down = page.getByTestId('timeline-down');
  await expect(down).toBeVisible();
  const first = await down.getByTitle(/Gear housing/).boundingBox(), second = await down.getByTitle(/Bracket/).boundingBox();
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);
  expect(Math.abs(second.x - first.x)).toBeLessThan(2);
  await down.scrollIntoViewIfNeeded();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/timeline-phone-${info.project.name}.png` });
});
