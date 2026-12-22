// Pictures of pages, landscape. node tools/shots.mjs <base url> <out dir> [page,page...]
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync } from 'node:fs';
import { launch } from './chrome.mjs';
const [base, out, list] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const pages = list.split(',');
const browser = await launch();
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let p; (p = pages.shift()) !== undefined; ) {
    const ctx = await browser.newContext({ viewport: { width: Number(process.env.W || 1440), height: Number(process.env.H || 900) } }), page = await ctx.newPage(), bad = [];
    page.on('pageerror', (e) => bad.push(e.message.slice(0, 200)));
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(base.length, base.length + 120)}`); });
    try { await page.goto(base + p, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(Number(process.env.WAIT || 3500)); await page.screenshot({ path: `${out}/${(p.replace(/^\//, '') || 'home').replace(/[/?=&]+/g, '_')}.jpg`, type: 'jpeg', quality: 70 }); } catch (e) { bad.push(e.message.slice(0, 200)); }
    console.log(p, bad.length ? [...new Set(bad)].join(' | ') : 'ok');
    await ctx.close();
  }
}));
await browser.close();
