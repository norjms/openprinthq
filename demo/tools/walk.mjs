// Opens every page of a built demo and says what it could not answer: a page added to the hub or the farm asks for
// something the recording does not have yet. node tools/walk.mjs <dist>     exits 1 when a page breaks, prints a
// warning for a missing answer (a line GitHub shows on the run). SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../serve.mjs';
import { launch } from './chrome.mjs';

const repo = new URL('../..', import.meta.url).pathname, SKIP = /logout|setup|invite|\/t\/|\/open\/|instances|genfilament/;
const routes = (dir, base) => { const out = []; const go = (d, p) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) go(join(d, e.name), /^\(/.test(e.name) ? p : `${p}/${e.name}`); if (existsSync(join(d, '+page.svelte'))) out.push(base + p || '/'); }; go(join(repo, dir), ''); return out; };
const fill = (p) => p.replace('[name]', 'H2D').replace('[craft]', 'laser').replace('/jobs/[id]', '/jobs/1').replace('[id]', '1');
const tabs = ['general', 'shop', 'slicing', 'sites', 'keys', 'updates'].map((t) => `/settings?tab=${t}`);
const pages = [...routes('frontend/src/routes', ''), ...routes('farm/web/src/routes', '/apps/farm')].filter((p) => !SKIP.test(p)).map(fill).concat(tabs);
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
await browser.close(); server.close();
for (const [u, p] of missing) console.log(`::warning::${p}: the recording has no answer for ${u}. Record the example shop again (docs/demo.md).`);
console.log(`${all} pages, ${broken} broken, ${missing.size} without an answer`);
process.exit(broken ? 1 : 0);
