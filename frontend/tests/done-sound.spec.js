// Settings, Just for you: the sound for a print that is done is a choice of the person, and it can be heard first.
import { test, expect } from '@playwright/test';

test('the sound is heard with Try it and saved with the checkbox', async ({ page }) => {
  const put = [];
  await page.addInitScript(() => {
    window.played = 0;
    const real = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a) { window.played++; return real.apply(this, a); };
  });
  await page.route('**/api/me/prefs', (r) => { put.push(r.request().postDataJSON()); return r.fulfill({ json: { saved: true, prefs: {} } }); });
  await page.goto('/settings');
  const box = page.locator('#done-sound');
  await expect(box.getByRole('checkbox')).not.toBeChecked();
  await box.getByRole('button', { name: 'Try it' }).click();
  await expect.poll(() => page.evaluate(() => window.played)).toBe(2);
  await box.getByRole('checkbox').check();
  await expect.poll(() => put).toEqual([{ done_sound: true }]);
  await expect(box.getByRole('checkbox')).toBeChecked();
});
