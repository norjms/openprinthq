// The user guide's pictures, taken from a built demo, so that a chapter shows today's pages with example data only.
// node tools/guide-pictures.mjs <dist> <out dir>      CI keeps them with every run ("guide-pictures"): when a page looks
// different, take the new picture from there into docs/guide/. SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync } from 'node:fs';
import { serve } from '../serve.mjs';
import { launch } from './chrome.mjs';

// name: the file in docs/guide/. at: the page. press: a button to press first, or several. tick: a box to
// show as ticked. show: an element, or left, top, width, height.
const PICTURES = [
  { name: 'queue-settings', at: '/apps/farm/app/queue', press: 'Settings', tick: 'Wait for a cleared plate', show: '[role=dialog]' },
  { name: 'queue-statistics', at: '/apps/farm/app/statistics', show: [290, 64, 1130, 584] },
  { name: 'shop-orders', at: '/orders', show: [290, 64, 1136, 710] },
  { name: 'phone-connect', at: '/devices#phone', show: '#phone' },
  { name: 'models-page', at: '/models/1', show: [290, 64, 1136, 710] },
  { name: 'models-review', at: '/slicing?tab=review', show: [290, 64, 1136, 654] },
  { name: 'slicers-laser', at: '/crafts/laser', show: [290, 306, 1136, 304] },
  { name: 'settings', at: '/settings?tab=printing', show: [290, 64, 1136, 798] },
  { name: 'settings-colors', at: '/settings?tab=you', press: ['Violet', 'Navy'], show: [0, 0, 1440, 810] },
  { name: 'alert-settings', at: '/settings?tab=alerts', show: '[data-testid=alert-ways]' }
];

const [dist, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const { server, url } = await serve({ dist }), browser = await launch();
let failed = 0;
for (const { name, at, press, tick, show } of PICTURES) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), path = `${out}/${name}.jpg`;
  try {
    await page.goto(url + at, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);
    await page.addStyleTag({ content: '[class^="ophq-demo"]{display:none!important}' });
    for (const name of [press || []].flat()) { await page.locator('main').getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(800); }
    if (tick) await page.getByLabel(tick).first().evaluate((box) => { box.checked = true; });  // only drawn: the demo refuses the change
    const how = { path, type: 'jpeg', quality: 82 };
    if (Array.isArray(show)) { const [x, y, width, height] = show; await page.screenshot({ ...how, clip: { x, y, width, height } }); }
    else await page.locator(show).last().screenshot({ ...how, timeout: 10000 });
    console.log(`${name}: taken`);
  } catch (e) {
    failed += 1;
    console.log(`::warning::${name}: ${e.message.split('\n')[0].slice(0, 200)}`);
    await page.screenshot({ path: `${out}/${name}-whole-page.jpg`, type: 'jpeg', quality: 60 }).catch(() => {});
  }
  await page.context().close();
}
await browser.close(); server.close();
console.log(`${PICTURES.length - failed} of ${PICTURES.length} pictures`);
