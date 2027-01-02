// Working with one model, against the hub itself: the License tab follows a save, a designer comes off again, an emptied
// field stays empty, the star leaves the rest of the page, and no page names a program this hub does not have.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR || '';
const make = async (page, name) => (await (await page.request.post('/api/v1/ingest', { multipart: { meta: JSON.stringify({ name, category: 'Desk', filament: 'Black PLA' }) } })).json()).id;

test('license, designer and credit follow a save', async ({ page }, info) => {
  const id = await make(page, `Licensed ${info.project.name}`);
  await page.goto(`/models/${id}?tab=license`, { waitUntil: 'networkidle' });
  await page.getByLabel('License for this design').selectOption('BY');
  await page.getByRole('button', { name: 'Save license and credit' }).click();
  await expect(page.getByText('license requires credit but no designer is set').first()).toBeVisible();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Designer name').fill(`Robin ${info.project.name}`);
  await page.getByRole('button', { name: 'Add designer' }).click();
  await page.getByRole('button', { name: 'Save license and credit' }).click();
  await expect(page.getByText('license requires credit but no designer is set')).toHaveCount(0);
  await expect(page.locator('.italic')).toContainText(`Robin ${info.project.name}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/model-license-${info.project.name}.png` });
  await page.getByLabel('Designer', { exact: true }).selectOption({ label: '(none)' });
  await page.getByRole('button', { name: 'Save license and credit' }).click();
  await expect(page.getByText('license requires credit but no designer is set').first()).toBeVisible();
  expect((await (await page.request.get(`/api/models/${id}`)).json()).designer_id).toBeNull();
});

test('an emptied category stays empty, and the star leaves the history', async ({ page }, info) => {
  const id = await make(page, `Edited ${info.project.name}`);
  await page.goto(`/models/${id}?tab=listing`, { waitUntil: 'networkidle' });
  await page.getByLabel('Category').fill('');
  await page.getByRole('button', { name: /^Save/ }).last().click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByLabel('Category')).toHaveValue('');
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByText(/Created\/updated via API/)).toBeVisible();
  await page.getByRole('button', { name: 'Add to favorites' }).click();
  await expect(page.getByRole('button', { name: 'Favorite', exact: true })).toBeVisible();
  await page.goto('/?view=favorites', { waitUntil: 'networkidle' });
  await expect(page.getByText(`Edited ${info.project.name}`)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/models-favorites-${info.project.name}.png` });
  await page.goto(`/models/${id}?tab=history`, { waitUntil: 'networkidle' });
  await expect(page.getByText(/Created\/updated via API/)).toBeVisible();
});

test('pages name only what this hub has', async ({ page }, info) => {
  const id = await make(page, `Plain ${info.project.name}`);
  for (const at of ['/new', '/sync', '/licenses', `/models/${id}?tab=files`, `/models/${id}?tab=photos`, `/models/${id}?tab=bom`]) {
    await page.goto(at, { waitUntil: 'networkidle' });
    await expect(page.locator('main, body').first()).not.toContainText(/Manyfold|DeltaPrints|Deltaprints|the DAM|inbox folder|Scan the inbox/);
    if (SHOTS && at !== '/licenses') await page.screenshot({ path: `${SHOTS}/library-${at.replace(/\W+/g, '-')}-${info.project.name}.png` });
  }
  await page.getByRole('button', { name: 'Delete permanently…' }).click();
  await expect(page.getByText('License records are kept')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/Manyfold|DeltaPrints/);
  await page.goto('/licenses', { waitUntil: 'networkidle' });
  await expect(page.getByText('Live products stay on the store until you hide them')).toBeVisible();
});
