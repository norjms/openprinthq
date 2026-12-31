// Adding a model by hand, against the hub itself: a ZIP from a model site, what was left out, photos that show at once,
// a second file with the same name, and a new version of a file.
import { test, expect } from '@playwright/test';
import { crc32 } from 'node:zlib';
const SHOTS = process.env.SHOTS_DIR || '';

/** One triangle as a binary STL; every size gives as many bytes. */
function stl(size) {
  const b = Buffer.alloc(134);
  b.write('part');
  b.writeUInt32LE(1, 80);
  [0, 0, 1, 0, 0, 0, size, 0, 0, 0, size, 0].forEach((v, i) => b.writeFloatLE(v, 84 + 4 * i));
  return b;
}
/** A ZIP that packs nothing. */
function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), same = Buffer.alloc(26);
    same.writeUInt16LE(20, 0); same.writeUInt32LE(crc32(data), 10); same.writeUInt32LE(data.length, 14); same.writeUInt32LE(data.length, 18); same.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04'), same, n, data);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02\x14\x00'), same, tail.subarray(0, 14), n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(18), count = Object.keys(files).length;
  end.writeUInt16LE(count, 4); end.writeUInt16LE(count, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from('PK\x05\x06'), end]);
}
const photo = (page, color) => page.evaluate((c) => {
  const x = document.createElement('canvas'); x.width = x.height = 640;
  const g = x.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 640, 640); return x.toDataURL('image/png').split(',')[1];
}, color).then((s) => Buffer.from(s, 'base64'));
const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
const contents = async (page, id, name) => {
  const f = (await (await page.request.get(`/api/models/${id}`)).json()).files_all.find((x) => x.filename === name);
  return (await page.request.get(f.download)).body();
};

test('a model from a ZIP, its photos and a new version of a file', async ({ page }, info) => {
  await page.goto('/new', { waitUntil: 'networkidle' });
  const [red, blue, green] = await Promise.all(['#a33', '#33a', '#3a3'].map((c) => photo(page, c)));
  await page.getByLabel('Name', { exact: true }).fill(`Cable clip ${info.project.name}`);
  await page.locator('input[type=file]').first().setInputFiles([
    file('cable-clip.zip', zip({ 'files/clip.stl': stl(10), 'README.txt': Buffer.from('hello') })), file('front.png', red), file('manual.pdf', Buffer.from('%PDF'))]);
  await page.getByRole('button', { name: 'Create model' }).click();
  await expect(page).toHaveURL(/\/models\/\d+$/);
  await expect(page.getByText('Left out of cable-clip.zip: README.txt')).toBeVisible();
  await expect(page.getByText('manual.pdf was left out: PDF is not a kind of file the hub uses')).toBeVisible();
  const id = page.url().match(/(\d+)$/)[1];
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/add-model-left-out-${info.project.name}.png` });

  await page.getByRole('tab', { name: /^Files/ }).click();
  await expect(page.getByRole('row', { name: /clip\.stl/ })).toBeVisible();
  const drop = page.locator('input[type=file][multiple]');
  await drop.setInputFiles([file('clip.stl', stl(20))]);
  await expect(page.getByRole('row', { name: /clip \(2\)\.stl/ })).toBeVisible();
  expect(await contents(page, id, 'clip.stl')).toEqual(stl(10));
  expect(await contents(page, id, 'clip (2).stl')).toEqual(stl(20));
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('row', { name: /clip\.stl/ }).getByRole('button', { name: 'Replace' }).click();
  await (await chooser).setFiles([file('clip.stl', stl(30))]);
  await expect(page.getByText('Replaced clip.stl')).toBeVisible();
  expect(await contents(page, id, 'clip.stl')).toEqual(stl(30));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/add-model-files-${info.project.name}.png` });

  await page.getByRole('tab', { name: /^Photos/ }).click();
  const shown = page.getByRole('combobox');
  await expect(shown).toHaveCount(1);
  await page.locator('input[type=file][multiple]').setInputFiles([file('side.png', blue), file('back.png', green), file('broken.jpg', Buffer.from('no'))]);
  await expect(shown).toHaveCount(3);
  await expect(page.getByText("broken.jpg was left out: it can't be read as a picture")).toBeVisible();
  await expect(shown.nth(0)).toHaveValue('hero');
  await shown.nth(2).selectOption('hero');
  await expect(page.getByText('HERO', { exact: true })).toHaveCount(1);
  await expect(shown.nth(0)).toHaveValue('hero');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/add-model-photos-${info.project.name}.png` });
});
