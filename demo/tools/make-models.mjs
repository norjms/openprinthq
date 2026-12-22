// Draws the demo's products (seed/catalog.json): shop pictures and build plates (seed/models/*.jpg) and the meshes
// made for the demo (*.stl). The shapes are made up here, except the openly licensed ones in seed/open-models.
//   node demo/tools/make-models.mjs     (needs farm/web/node_modules and a Chromium, see tools/chrome.mjs)
// SPDX-License-Identifier: AGPL-3.0-or-later
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './chrome.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const three = path.join(here, '../../farm/web/node_modules/three');
const out = path.join(here, '../seed/models');
const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const f = p === '/' ? path.join(here, 'models.html') : p.startsWith('/three/') ? path.join(three, p.slice(7))
    : p.startsWith('/open/') ? path.join(here, '../seed/open-models', p.slice(6)) : null;
  if (!f || p.includes('..') || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); fs.createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1');
await new Promise((ok) => srv.once('listening', ok));
const b = await launch(); const pg = await b.newPage({ viewport: { width: 820, height: 620 } });
pg.on('pageerror', (e) => console.error('page:', e.message));
await pg.goto(`http://127.0.0.1:${srv.address().port}/`); await pg.waitForFunction('window.ready');
const catalog = JSON.parse(fs.readFileSync(path.join(here, '../seed/catalog.json'), 'utf8'));
fs.mkdirSync(out, { recursive: true });
const jpg = async (file, items, color, opts) => fs.writeFileSync(path.join(out, file), Buffer.from((await pg.evaluate(([a, b, c]) => window.shoot(a, b, c), [items, color, opts])).split(',')[1], 'base64'));
for (const p of catalog.products) {
  const hero = p.hero || p.plates[0].slice(0, 1), color = p.colors[0][1];
  await jpg(`${p.slug}.jpg`, hero, color, { shop: true });
  await jpg(`${p.slug}-2.jpg`, hero, (p.colors[1] || p.colors[0])[1], { shop: true, turn: 2.2 });
  for (const [i, plate] of p.plates.entries()) await jpg(`${p.slug}-plate-${i + 1}.jpg`, plate, color, { plate: true });
}
for (const n of await pg.evaluate('window.names')) fs.writeFileSync(path.join(out, n + '.stl'), Buffer.from(await pg.evaluate((x) => window.stl(x), n), 'base64'));
await b.close(); srv.close();
