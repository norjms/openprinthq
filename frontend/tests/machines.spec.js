// Lasers and UV printers on the Laser overview (docs/machines.md), with made-up machines: the hub is asked for them by the
// backend's own tests. The pictures go with the other screens.
import { test, expect } from '@playwright/test';

const models = [{ id: 'p2s', label: 'xTool P2S', by: 'address' }, { id: 'f1ultra', label: 'xTool F1 Ultra', by: 'address' }, { id: 'e1', label: 'eufyMake E1', by: 'account' }];
const inks = [['Cyan', '#00AEEF', 90], ['Magenta', '#EC008C', 41], ['Yellow', '#FFF200', 77], ['Black', '#231F20', 64], ['White', '#FFFFFF', 22], ['Gloss', '#D9E3E8', 58]];
const machines = [
  { id: 1, model: 'p2s', label: 'xTool P2S', name: 'Big laser', host: '10.0.0.40', seen_at: new Date().toISOString(), status: { state: 'working', text: 'Working', elapsed_s: 754, laser_w: ['55'], firmware: '40.22.009.01' } },
  { id: 2, model: 'f1ultra', label: 'xTool F1 Ultra', name: 'Galvo', host: '10.0.0.40', seen_at: new Date().toISOString(), status: { state: 'pairing', text: 'Wants its button pressed before it talks to this hub' } },
  { id: 3, model: 'e1', label: 'eufyMake E1', name: 'UV printer', host: null, seen_at: new Date().toISOString(),
    status: { state: 'working', text: 'Printing', progress: 42.5, elapsed_s: 1500, left_s: 2040, waste_full: 40, supplies: inks.map(([label, color, percent]) => ({ label, color, percent, missing: false })) } }
];

test('the machines and what each is doing, and adding one', async ({ page }, info) => {
  const shot = (name) => process.env.SHOTS_DIR && page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${info.project.name}.png` });
  const sent = [];
  let list = [];
  await page.route('**/api/machines/v1**', async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { machines: list, models, can_change: true } });
    const b = r.request().postDataJSON();
    sent.push(b);
    if (b.model === 'e1' && !b.code) return r.fulfill({ json: { added: [], needs_code: true, step: 's' } });
    list = machines;
    return r.fulfill({ json: { added: [b.model === 'e1' ? machines[2] : machines[0]] } });
  });
  await page.goto('/crafts/laser', { waitUntil: 'networkidle' });
  await expect(page.getByText('It never starts, stops or moves a machine')).toBeVisible();
  await page.getByRole('button', { name: 'Add a machine' }).click();
  await page.getByRole('combobox', { name: /^Machine/ }).selectOption('e1');
  await page.getByLabel('Email').fill('me@example.com');
  await page.getByLabel('Password').fill('not a real one');
  await shot('machines-add');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Code').fill('123456');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  expect(sent[1]).toMatchObject({ code: '123456', step: 's', region: 'us' });
  const uv = page.getByRole('article', { name: 'UV printer' });
  await expect(uv).toContainText('43%, 25m so far, 34m left');
  await expect(uv).toContainText('Waste tank40% full');
  await expect(page.getByRole('article', { name: 'Galvo' }).getByRole('button', { name: 'Connect' })).toBeVisible();
  await page.waitForTimeout(400);
  await shot('machines');
});
