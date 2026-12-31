// After a build: every link, heading and picture inside the site has to exist. Stops the build when one does not.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
const base = '/guide';
const pages = readdirSync(dist, { recursive: true }).filter((f) => f.endsWith('.html'));
const read = (f) => readFileSync(join(dist, f), 'utf8');
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const faults = [];
let links = 0, pictures = 0;
const outside = new Set();

for (const page of pages) {
  const html = read(page);
  for (const [, , to] of html.matchAll(/<(?:a|link|img|script|source)\b[^>]*?\s(href|src)="([^"]*)"/g)) {
    const href = to.replace(/&amp;/g, '&');
    if (/^(https?:|mailto:|data:)/.test(href)) { outside.add(href); continue; }
    const [path, hash] = href.split('#');
    links += 1;
    let file = page;
    if (path) {
      if (!path.startsWith(`${base}/`)) { faults.push(`${page}: ${href} leaves ${base}`); continue; }
      file = decodeURI(path.slice(base.length)).replace(/^\//, '').split('?')[0];
      if (!file || file.endsWith('/')) file += 'index.html';
      if (!existsSync(join(dist, file)) || statSync(join(dist, file)).isDirectory()) { faults.push(`${page}: ${href} is missing`); continue; }
    }
    if (hash && file.endsWith('.html') && !ids(read(file)).has(decodeURIComponent(hash))) faults.push(`${page}: no heading for ${href}`);
  }
  pictures += (html.match(/<img\b/g) || []).length;
}
if (process.argv.includes('--outside')) console.log([...outside].sort().join('\n'));
if (faults.length) { console.error(faults.join('\n')); process.exit(1); }
console.log(`${pages.length} pages, ${links} links inside the site and ${pictures} pictures: all there`);
