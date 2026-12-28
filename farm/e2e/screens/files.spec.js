// The Files page: files in folders, sorting, tags and notes, the picture of a plate over the whole window, and a newer file
// for jobs that wait with the old one.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/files-${name}.png` }) : null);
test.use({ viewport: { width: 1440, height: 900 } });

const day = (n) => new Date(Date.now() - n * 86400e3).toISOString();
const TAGS = [{ id: 1, name: 'Shop', file_count: 2 }, { id: 2, name: 'Needs PETG', file_count: 1 }, { id: 3, name: 'Gifts', file_count: 1 }];
const file = (id, filename, more = {}) => ({ id, filename, file_type: '3mf', file_size: 1.4e6 * id, folder_id: null, created_at: day(id), print_count: 0, tags: [], ...more });
const FILES = [
  file(1, 'Wall hook v3.gcode.3mf', { folder_id: 11, sliced_for_model: 'H2D', print_time_seconds: 5820, filament_used_grams: 38, print_count: 14, tags: [TAGS[0], TAGS[1]], has_notes: true }),
  file(2, 'Desk organizer.gcode.3mf', { folder_id: 10, sliced_for_model: 'H2D', print_time_seconds: 24300, filament_used_grams: 212, print_count: 3, tags: [TAGS[0]], external_url: 'https://www.example.com/organizer' }),
  file(3, 'Lamp shade.stl', { tags: [TAGS[2]] }),
  file(4, 'Cable clip set.gcode.3mf', { folder_id: 12, sliced_for_model: 'X1C', print_time_seconds: 2700, filament_used_grams: 11, print_count: 31 }),
  file(5, 'Plant pot.3mf', { folder_id: 12 }),
  file(6, 'Bench dog.gcode', { sliced_for_model: 'MK4S', print_time_seconds: 3480, filament_used_grams: 24, print_count: 2 })
];
const FOLDERS = [{ id: 10, name: 'Shop', children: [{ id: 11, name: 'Hooks', children: [] }] }, { id: 12, name: 'Home', children: [] }];
const plate = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" rx="8" fill="#232b36"/><g fill="${['#5cb8ff', '#ff9b52', '#9be28f'][n % 3]}"><circle cx="100" cy="95" r="${46 - n * 6}"/><rect x="40" y="${140 - n * 4}" width="120" height="22" rx="6"/></g></svg>`;

async function open(page, queue = []) {
  const sent = [];
  await page.route('**/api/library-status', (r) => r.fulfill({ json: { available: false } }));
  await page.route(/\/engine\/api\/v1\/(library|queue)/, async (r) => {
    const q = r.request(), to = q.url().replace(/^.*\/engine\/api\/v1/, '');
    if (q.method() !== 'GET') { sent.push([q.method(), to, q.postDataJSON()]); return r.fulfill({ json: { id: 77, name: 'New' } }); }
    if (to.startsWith('/queue')) return r.fulfill({ json: queue });
    if (to.includes('/folders')) return r.fulfill({ json: FOLDERS });
    if (to.includes('/tags')) return r.fulfill({ json: TAGS });
    if (to.endsWith('/plates')) return r.fulfill({ json: { plates: [1, 2, 3].map((index) => ({ index, name: `Plate ${index}`, has_thumbnail: true })) } });
    if (/thumbnail/.test(to)) return r.fulfill({ contentType: 'image/svg+xml', body: plate(Number(to.match(/plate-thumbnail\/(\d)/)?.[1] || to.match(/files\/(\d)/)[1])) });
    if (/\/files\/\d+$/.test(to)) return r.fulfill({ json: { id: 1, notes: 'Print the hook side down. Holds 4 kg.' } });
    return r.fulfill({ json: to.includes('include_root=false') ? FILES : FILES.filter((f) => !f.folder_id) });
  });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/files`);
  await expect(page.getByRole('group', { name: 'Lamp shade.stl' })).toBeVisible();
  return sent;
}
const names = (page) => page.locator('.what > .open');

test('files in folders are found, by name, folder, tag and printer', async ({ page }) => {
  await open(page);
  await expect(names(page)).toHaveCount(6);
  await shot(page, 'list');
  await page.getByLabel('Search files').fill('hooks h2d');
  await expect(names(page)).toHaveText(['Wall hook v3.gcode.3mf']);
  await page.getByLabel('Search files').fill('');
  await page.getByLabel('Folder', { exact: true }).selectOption('Shop');
  await expect(names(page)).toHaveCount(2);
  await page.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'Needs PETG' }).click();
  await expect(names(page)).toHaveText(['Wall hook v3.gcode.3mf']);
});

test('what a print takes sorts the files, and pictures are still there', async ({ page }) => {
  await open(page);
  await page.locator('[data-col=time]').click();
  await expect(names(page).first()).toHaveText('Cable clip set.gcode.3mf');
  await page.locator('[data-col=time]').click();
  await expect(names(page).first()).toHaveText('Desk organizer.gcode.3mf');
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  await expect(page.locator('.pic')).toHaveCount(6);
  await shot(page, 'pictures');
});

test('a note and a new tag', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'More for Wall hook v3.gcode.3mf' }).click();
  await page.getByRole('menuitem', { name: 'Notes, tags and folder' }).click();
  const box = page.getByRole('dialog');
  await expect(box.getByLabel('Note', { exact: true })).toHaveValue(/hook side down/);
  await shot(page, 'details');
  await box.getByLabel('Note', { exact: true }).fill('Four walls.');
  await box.getByLabel('Tags').fill('Tested');
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box).toHaveCount(0);
  expect(sent).toEqual([['PUT', '/library/files/1', { notes: 'Four walls.' }], ['POST', '/library/tags', { name: 'Tested' }], ['POST', '/library/tags/bulk-assign', { file_ids: [1], tag_ids: [1, 2, 77], action: 'replace' }]]);
});

test('several files get a tag and a folder', async ({ page }) => {
  const sent = await open(page);
  await page.getByLabel('Select Lamp shade.stl').check();
  await page.getByLabel('Select Plant pot.3mf').check();
  await page.getByTestId('picked').getByRole('button', { name: 'Tags and folder' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Gifts' }).click();
  await page.getByRole('dialog').getByLabel('Folder').selectOption({ label: 'Home' });
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/library/tags/bulk-assign', { file_ids: [3, 5], tag_ids: [3], action: 'add' }], ['POST', '/library/files/move', { file_ids: [3, 5], folder_id: 12 }]]);
});

test('the plate fills the window, and the arrow keys turn to the next', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Preview Desk organizer.gcode.3mf' }).click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect.poll(async () => (await page.locator('.preview-dialog').boundingBox())).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.plate.on')).toContainText('Plate 2');
  const box = (s) => page.locator(s).boundingBox(), stage = await box('.pv-stage'), img = await box('.pv-img');
  expect(img.y + img.height).toBeLessThanOrEqual(stage.y + stage.height + 1);      // the whole plate, not its top half
  await shot(page, 'plate');
  await page.keyboard.press('Escape');
  await expect(page.locator('.full')).toHaveCount(0);
  await expect(page.locator('.preview-dialog')).toBeVisible();
});

test('waiting jobs take the newer file', async ({ page }) => {
  const job = (id, name, more) => ({ id, status: 'pending', library_file_id: 90 + id, library_file_name: name, position: id, ...more });
  const sent = await open(page, [job(1, 'Vase.gcode.3mf', { target_model: 'H2D' }), job(2, 'Wall hook v2.gcode.3mf', { printer_name: 'H2D left' }), job(3, 'Wall hook.gcode.3mf', { target_model: 'H2D', manual_start: true })]);
  await page.getByRole('button', { name: 'More for Wall hook v3.gcode.3mf' }).click();
  await page.getByRole('menuitem', { name: 'Use it for waiting jobs' }).click();
  await expect(page.getByRole('dialog').locator('input:checked')).toHaveCount(2);
  await shot(page, 'newer');
  await page.getByRole('button', { name: 'Change 2 jobs' }).click();
  await expect(page.getByRole('status')).toContainText('2 waiting jobs will print this file.');
  expect(sent).toEqual([['PATCH', '/queue/2', { library_file_id: 1 }], ['PATCH', '/queue/3', { library_file_id: 1 }]]);
});
