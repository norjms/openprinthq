// Opens every page of a built demo and says what it could not answer: a page added to the hub or the farm asks for
// something the recording does not have yet. node tools/walk.mjs <dist>     exits 1 when a page breaks, prints a
// warning for a missing answer (a line GitHub shows on the run). SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../serve.mjs';
import { launch } from './chrome.mjs';

const repo = new URL('../..', import.meta.url).pathname, SKIP = /logout|setup|invite|\/t\/|\/open\/|instances|genfilament/;
const routes = (dir, base) => { const out = []; const go = (d, p) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) go(join(d, e.name), /^\(/.test(e.name) ? p : `${p}/${e.name}`); if (existsSync(join(d, '+page.svelte'))) out.push(base + p || '/'); }; go(join(repo, dir), ''); return out; };
const fill = (p) => p.replace('[name]', 'H2D').replace('[craft]', 'laser').replace('/jobs/[id]', '/jobs/1').replace('[id]', '1');
const tabs = ['you', 'printing', 'slicing', 'costs', 'sensors', 'alerts', 'shop', 'accounts', 'keys', 'updates', 'installation'].map((t) => `/settings?tab=${t}`);
const pages = [...routes('frontend/src/routes', ''), ...routes('farm/web/src/routes', '/apps/farm')].filter((p) => !SKIP.test(p)).map(fill).concat(tabs, '/apps/laser/');
const QUIET = /\/camera\/stream|\/klipper\/console|\/cover\b|filament\/?$|\/library\/models\//;
const { server, url } = await serve({ dist: process.argv[2] }), browser = await launch();
let broken = 0; const missing = new Map(), all = pages.length;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let p; (p = pages.shift()) !== undefined; ) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await ctx.newPage();
    page.on('pageerror', (e) => { broken += 1; console.log(`::error::${p}: ${e.message.slice(0, 200)}`); });
    page.on('request', (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) { broken += 1; console.log(`::error::${p} asked ${new URL(r.url()).host}`); } });
    page.on('response', (r) => { const u = r.url().slice(url.length); if (r.status() === 404 && !QUIET.test(u)) missing.set(u.replace(/\d+/g, '#').slice(0, 120), p); });
    try { await page.goto(url + p, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000); if (!await page.locator('.ophq-demo-say').count()) { broken += 1; console.log(`::error::${p}: no demo bar`); } } catch (e) { broken += 1; console.log(`::error::${p}: ${e.message.slice(0, 200)}`); }
    await ctx.close();
  }
}));
// Laser Crafting opens a visitor's own file. Its words must not leave the tab: every request made meanwhile is looked at.
{
  const SECRET = 'visitors-own-drawing', page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true })).newPage(), sent = [];
  const wrong = (m) => { broken += 1; console.log(`::error::/apps/laser/: ${m}`); };
  try {
    await page.goto(url + '/apps/laser/'); await page.waitForSelector('.ophq-demo-try button');
    page.on('request', (r) => { if (/^(blob|data):/.test(r.url())) return; if (r.method() !== 'GET' || r.postData() || r.url().includes(SECRET)) sent.push(`${r.method()} ${r.url().slice(url.length)}`); });
    const convert = async (want, to) => {
      await page.waitForFunction((w) => document.querySelector('#info')?.textContent.includes(w), want, { timeout: 15000 });
      await page.click(`#targets label:has(input[value="${to}"])`); await page.click('#go');
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#results a[download]')]); return d.suggestedFilename();
    };
    await page.setInputFiles('#file', { name: `${SECRET}.svg`, mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm" viewBox="0 0 50 50"><title>${SECRET}</title><rect x="5" y="5" width="40" height="40" fill="none" stroke="#f00"/></svg>`) });
    const names = [await convert(SECRET, 'lac-r1')];
    for (const [i, to, name] of [[0, 'lac-r1', 'demo-phone-stand'], [1, 'svg', 'demo-coasters']]) { await page.locator('.ophq-demo-try button').nth(i).click(); names.push(await convert(name, to)); }
    console.log(`laser: ${names.join(', ')}`);
  } catch (e) { wrong(e.message.slice(0, 300)); }
  if (sent.length) wrong(`a visitor's file made these requests: ${sent.slice(0, 5).join(', ')}`);
}
// Someone who was here before a new version: their browser still has the older worker, whose data is gone.
{
  const file = join(process.argv[2], 'sw.js'), now = readFileSync(file, 'utf8'), ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const visit = async () => { const p = await ctx.newPage(); await p.goto(url + '/find', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('h1', { timeout: 15000 }).catch(() => {}); const t = (await p.locator('h1').allInnerTexts())[0]; await p.close(); return t; };
  try {
    writeFileSync(file, now.replace(/const BUILD = '\w+'/, "const BUILD = 'gone'"));
    const before = await visit(); writeFileSync(file, now); const after = await visit();
    console.log(`a returning visitor: ${before}, then ${after}`);
    if (before === after || after !== 'Find models') { broken += 1; console.log(`::error::a returning visitor sees "${after}" after an update`); }
  } finally { writeFileSync(file, now); }
  await ctx.close();
}
await browser.close(); server.close();
for (const [u, p] of missing) console.log(`::warning::${p}: the recording has no answer for ${u}. Record the example shop again (docs/demo.md).`);
console.log(`${all} pages, ${broken} broken, ${missing.size} without an answer`);
process.exit(broken ? 1 : 0);
