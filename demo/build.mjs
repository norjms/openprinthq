// Builds the demo site into demo/dist: the hub's and the farm's pages, the recorded example answers, the service
// worker and the page script. Checks every file for anything private and stops if it finds some.
//   node build.mjs [--preview] [--out dir]     --preview also works without https (serve.mjs on a home network)
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REFUSALS } from './src/sim.js';
import { findPrivate } from './tools/private.mjs';

const here = new URL('.', import.meta.url).pathname, repo = join(here, '..'), preview = process.argv.includes('--preview');
const at = process.argv.indexOf('--out'), dist = at > 0 ? resolve(process.argv[at + 1]) : join(here, preview ? 'dist-preview' : 'dist'), worker = join(here, 'dist-worker');
const hub = join(repo, 'frontend/build'), farm = join(repo, 'farm/web/build-demo');
for (const d of [hub, farm]) if (!existsSync(join(d, 'index.html'))) { console.error(`Missing ${relative(repo, d)}: see docs/demo.md for the two page builds that come first.`); process.exit(1); }
if (existsSync(dist)) { console.error(`${relative(repo, dist)} is already there. Build into an empty place: move it away first.`); process.exit(1); }

mkdirSync(join(dist, 'apps/farm'), { recursive: true }); mkdirSync(join(dist, 'demo/files'), { recursive: true }); mkdirSync(worker, { recursive: true });
cpSync(hub, dist, { recursive: true }); cpSync(farm, join(dist, 'apps/farm'), { recursive: true }); cpSync(join(here, 'snapshot/blobs'), join(dist, 'demo/files'), { recursive: true });
// A hub at home shows camera pictures every 2 seconds. Here they come about every 10, and the page says so.
let said = 0;
for (const n of readdirSync(join(dist, '_app/immutable/nodes'))) {
  const f = join(dist, '_app/immutable/nodes', n), t = readFileSync(f, 'utf8'), u = t.replaceAll('refreshed every 2 seconds', 'refreshed about every 10 seconds');
  if (u !== t) { writeFileSync(f, u); said += 1; }
}
if (!said) { console.error('The Cameras page no longer says "refreshed every 2 seconds": see build.mjs.'); process.exit(1); }
const data = gunzipSync(readFileSync(join(here, 'snapshot/data.json.gz')));
const src = (f) => readFileSync(join(here, 'src', f), 'utf8');
const build = createHash('sha256').update(data).update(src('sim.js')).update(src('live.js')).update(src('sw.js')).digest('hex').slice(0, 12);
writeFileSync(join(dist, `demo/data-${build}.json`), data);
writeFileSync(join(dist, 'sw.js'), src('sw.js').replace('__BUILD__', build).replace("'./sim.js'", "'/demo/sim.js'"));
writeFileSync(join(dist, 'demo/sim.js'), src('sim.js')); writeFileSync(join(dist, 'demo/live.js'), src('live.js')); writeFileSync(join(dist, 'demo/boot.css'), src('boot.css'));
writeFileSync(join(dist, 'demo/boot.js'), src('boot.js').replace('__REFUSALS__', () => JSON.stringify(REFUSALS)).replace('__PREVIEW__', String(preview)));
writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
cpSync(join(here, 'seed/open-models/ATTRIBUTION.md'), join(dist, 'demo/ATTRIBUTION.txt'));

// Both pages load the demo's script first; their own inline scripts are named in the policy by their fingerprint.
const hashes = new Set();
for (const f of ['index.html', 'apps/farm/index.html']) {
  let h = readFileSync(join(dist, f), 'utf8');
  h = h.replace(/<head>/, '<head>\n    <meta name="robots" content="noindex" />\n    <script src="/demo/boot.js" data-page="' + (f === 'index.html' ? 'hub' : 'farm') + '"></script>');
  for (const m of h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) hashes.add(`'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  writeFileSync(join(dist, f), h);
}
const headers = {
  'content-security-policy': ["default-src 'none'", `script-src 'self' 'wasm-unsafe-eval' ${[...hashes].join(' ')}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data:", "connect-src 'self' blob: data:", "worker-src 'self' blob:", "manifest-src 'self'", "frame-src 'self'", "frame-ancestors 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'"].join('; '),
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'x-robots-tag': 'noindex', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), bluetooth=(), payment=()', 'strict-transport-security': 'max-age=31536000', 'cache-control': 'no-cache'
};
writeFileSync(join(dist, '_headers'), '/*\n' + Object.entries(headers).filter(([k]) => k !== 'cache-control').map(([k, v]) => `  ${k}: ${v}`).join('\n') + '\n/_app/immutable/*\n  cache-control: public, max-age=31536000, immutable\n/apps/farm/_app/immutable/*\n  cache-control: public, max-age=31536000, immutable\n/demo/files/*\n  cache-control: public, max-age=31536000, immutable\n');
writeFileSync(join(worker, 'headers.mjs'), `export const HEADERS = ${JSON.stringify(headers, null, 1)};\n`);
for (const f of ['relay.mjs', 'worker.mjs']) cpSync(join(here, 'relay', f), join(worker, f));

// Look through everything that would be public.
const ALLOW = JSON.parse(readFileSync(join(here, 'tools/private-allow.json')));
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const problems = [], all = walk(dist);
for (const p of all) {
  const name = relative(dist, p);
  if (/\.map$/.test(name) || /(^|\/)\.env/.test(name)) problems.push(`${name}: must not be published`);
  if (['.js', '.mjs', '.css', '.html', '.json', '.txt', '.svg', '.csv', '.md', ''].includes(extname(p))) for (const x of findPrivate(readFileSync(p, 'utf8'), ALLOW)) problems.push(`${name}: ${x}`);
  if (/\.jpe?g$/.test(name) && /Exif|http:\/\/ns\.adobe\.com/.test(readFileSync(p).subarray(0, 4000).toString('latin1'))) problems.push(`${name}: the picture has metadata`);
}
if (problems.length) { console.error('Private things in the build:\n' + problems.slice(0, 60).join('\n')); process.exit(1); }
console.log(`${relative(repo, dist)}: ${all.length} files, ${Math.round(all.reduce((n, p) => n + statSync(p).size, 0) / 1e6)} MB, largest ${Math.round(Math.max(...all.map((p) => statSync(p).size)) / 1e6)} MB, build ${build}`);
