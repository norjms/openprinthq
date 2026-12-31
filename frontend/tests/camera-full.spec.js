// Farm > Cameras: a progress bar on every camera, and one camera over the whole window with zoom, what the printer is
// doing under it, and a double-click to leave. Settings, Just for you: the pages a person keeps in their sidebar.
import { test, expect } from '@playwright/test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const shot = async (page, name) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${page.viewportSize().width}.png` }); };

test('a camera over the whole window', async ({ page }) => {
  await page.route('**/api/farm', (r) => r.fulfill({ json: {
    printers: [{ name: 'H2D', online: true, busy: true, progress: 64, state: 'running', job: 'Gear housing', eta_minutes: 95, nozzle_temp: 219.6, bed_temp: 55 }, { name: 'MK3S', online: true, busy: false, ready: true, state: 'idle' }],
    checks: [], queue: [], timeline: [], plates: [], history: [], maintenance: [] } }));
  await page.route('**/api/farm/cameras', (r) => r.fulfill({ json: { cameras: { H2D: 'on', MK3S: 'on' } } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  await page.route('**/api/mobile/v1/printers/*/snapshot*', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.goto('/farm?view=cameras');
  await expect(page.getByRole('progressbar', { name: 'H2D progress' })).toHaveAttribute('aria-valuenow', '64');
  await expect(page.getByRole('progressbar', { name: 'MK3S progress' })).toHaveAttribute('aria-valuenow', '0');
  await shot(page, 'cameras-progress');
  await page.getByRole('button', { name: 'Open the camera on H2D full screen' }).click();
  const full = page.getByRole('dialog', { name: 'Camera on H2D' });
  await expect(full.getByAltText('Camera on H2D')).toBeVisible();
  await expect(full.getByTestId('print-line')).toContainText('Gear housing');
  await expect(full.getByTestId('print-line')).toContainText('Nozzle 220°C');
  await full.getByRole('button', { name: 'Zoom in' }).click();
  await expect(full.getByRole('button', { name: 'Show the whole picture' })).toHaveText('150%');
  await shot(page, 'camera-full');
  await full.getByRole('group', { name: /Camera picture/ }).dblclick({ position: { x: 200, y: 200 } });
  await expect(full).toHaveCount(0);
  await page.getByRole('button', { name: 'Open the camera on MK3S full screen' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a page taken out of the sidebar leaves it, and comes back', async ({ page }) => {
  // The development sign-in has no person to keep it for, so the choice is kept here (the server's part: test_theme.py).
  let hidden = [];
  await page.route('**/api/me/prefs', async (r) => { hidden = r.request().postDataJSON().hidden_pages; await r.fulfill({ json: { saved: true } }); });
  await page.route('**/api/nav/v1*', async (r) => {
    const d = await (await r.fetch()).json();
    if (!r.request().url().includes('all=true')) d.groups = d.groups.map((g) => ({ ...g, items: g.items.filter((i) => !hidden.includes(i.id)) }));
    await r.fulfill({ json: { ...d, hidden } });
  });
  await page.goto('/settings');
  const side = page.locator('.ah-sidebar__nav'), box = page.locator('#sidebar');
  await expect(side.getByText('Quotes')).toBeVisible();
  await expect(box.getByLabel('Settings', { exact: true })).toBeDisabled();
  try {
    await box.getByLabel('Quotes').uncheck();
    await expect(side.getByText('Quotes')).toHaveCount(0);
    await shot(page, 'your-sidebar');
    await page.reload();
    await expect(box.getByLabel('Quotes')).not.toBeChecked();
  } finally { await box.getByRole('button', { name: 'Show every page' }).click(); }
  await expect(side.getByText('Quotes')).toBeVisible();
});
