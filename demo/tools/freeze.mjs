// Turns a recording (tools/capture.mjs) into the demo's snapshot: demo/snapshot/data.json.gz and demo/snapshot/blobs/.
// Takes out what a visitor has no use for (addresses of the throwaway stack, its keys), and stops when anything that
// looks private is left. node tools/freeze.mjs <capture dir>
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { findPrivate } from './private.mjs';

const [cap] = process.argv.slice(2), here = new URL('..', import.meta.url).pathname, out = join(here, 'snapshot');
const catalog = JSON.parse(readFileSync(join(here, 'seed/catalog.json'))), recorded = JSON.parse(readFileSync(join(here, 'seed/recorded.json')));
const { at, answers } = JSON.parse(readFileSync(join(cap, 'capture.json')));
const F = '/apps/farm/api', E = F + '/engine/api/v1', site = 'https://demo.openprinthq.com';
mkdirSync(join(out, 'blobs'), { recursive: true });

// Answers that are never needed: the sim makes them, or they repeat a longer one.
const drop = [/\/camera\/snapshot/, /frame\.jpeg/, /\/cover(\?|$)/, /^\/media\/\d+\/original$/, new RegExp(`^${E}/archives/\\?limit=80$`), new RegExp(`^${E}/print-log/\\?(?!limit=500$)`), /date_from/, /\/api\/platform\/shares/];
for (const k of Object.keys(answers)) if (drop.some((r) => r.test(k))) delete answers[k];

// The recording had its printers look connected (overlay.mjs); kept is what the engine says with nothing connected.
for (const [k, a] of Object.entries(answers)) if (/\/printers\/\d+\/status$/.test(k)) { if (!a.json.demo_base) throw new Error(`${k} has no answer of the engine's own`); a.json = a.json.demo_base; }

// What the pages show about the installation itself.
const set = (k, f) => { if (answers[k]?.json !== undefined) answers[k].json = f(answers[k].json); };
set(`${F}/integration-token`, () => ({ token: 'ophq_example_not_a_real_token' }));
set(`${F}/api-keys`, (l) => l.map((x) => ({ ...x, id: 'example', label: 'OpenPrintHQ hub' })));
set(`${F}/instance`, (d) => ({ ...d, subdomain: 'demo', dbName: 'demo', engineVersion: 'openprinthq-engine' }));
set(`${F}/admin/instances`, (d) => ({ instances: d.instances.map((i) => ({ ...i, subdomain: 'demo', engine_version: 'openprinthq-engine' })) }));
set(`${F}/admin/users`, (d) => ({ users: d.users.map((u) => ({ ...u, display_name: 'Demo visitor', subdomain: 'demo' })) }));
set(`${F}/me`, (d) => ({ ...d, displayName: 'Demo visitor' }));
set(`${F}/slicer/info`, (d) => ({ ...d, version: '2.6.0', desktop_url: null, desktop: null, desktop_open: false, desktop_print_host: null, print_host: `${site}/apps/farm/printhost`, addon: { ...d.addon, url: `${site}/apps/farm` } }));
set('/api/platform/teams', (d) => ({ ...d, source_root: '/library' }));
set('/api/connections', (l) => l.map((c) => (c.kind === 'openprinthq' ? { ...c, config: { ...c.config, url: 'http://farm.example:8080' } } : c)));
set('/api/stores/etsy', (d) => { const { options_error, ...r } = d; return { ...r, options: { shipping_profiles: [], return_policies: [], readiness_states: [] }, redirect_uri: `${site}/oauth/etsy/callback`, webhook_url: `${site}/hooks/etsy` }; });
answers[`${F}/camera/ice`] = { json: { iceServers: [] } };            // nothing outside is ever asked
answers[`${F}/link/printers`] = { json: { enabled: false, printers: [] } };
answers['/api/updates/v1'] = { json: JSON.parse(readFileSync(join(here, 'seed/updates.json'))) };
answers['/api/slicer/machines'] = { json: { items: [], total: 0 } };
for (const k of ['process', 'filament']) answers[`/api/slicer/presets/${k}`] = { json: { items: [] } };

// Files: named by what is in them, once each.
const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'text/csv': 'csv', 'text/plain': 'txt', 'model/stl': 'stl', 'application/octet-stream': 'bin' };
const keep = (bytes, type) => { const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext[type] || 'bin'}`; writeFileSync(join(out, 'blobs', name), bytes); return name; };
const files = answers[`${E}/library/files`].json;
for (const [k, a] of Object.entries(answers)) {
  if (!a.blob) continue;
  a.blob = keep(readFileSync(join(cap, 'blobs', a.blob)), a.type);
  const id = k.match(/\/library\/files\/(\d+)\/download$/)?.[1];
  if (id) a.name = files.find((f) => String(f.id) === id)?.filename;
  if (k.endsWith('.csv') || a.type === 'text/csv') a.name = 'openprinthq-demo.csv';
}

const cards = answers['/api/models?page=1&per=60&sort=recent'].json.items;
const found = catalog.products.filter((p) => p.license).map((p, i) => { const c = cards.find((x) => x.name === p.name); return { id: `open-${i + 1}`, platform: 'github', url: p.source, title: p.name, creator: p.designer[0], cover: c.thumb, license: p.license[0], license_label: p.license[1], sellable: true, downloads: null, imported_model_id: c.id, ip_flags: [] }; });

// Find models: a few invented designs that may be printed but not sold.
const PERSONAL = [['Spiral bud vase', 'Willow Example', 'twist-vase-2', 'BY-NC', 'CC BY-NC 4.0'], ['Desk headphone hook', 'Northlight Example', 'headphone-stand-2', 'BY-NC-SA', 'CC BY-NC-SA 4.0'],
  ['Hex planter with saucer', 'Willow Example', 'hex-planter-2', 'BY-NC-ND', 'CC BY-NC-ND 4.0'], ['Fidget gears for small hands', 'Tinker Example', 'gear-set-2', 'BY-NC', 'CC BY-NC 4.0']];
PERSONAL.forEach(([title, creator, pic, license, license_label], i) => {
  const cover = `/media/example/${i + 1}`;
  answers[cover] = { blob: keep(readFileSync(join(here, `seed/models/${pic}.jpg`)), 'image/jpeg'), type: 'image/jpeg' };
  found.push({ id: `personal-${i + 1}`, platform: 'example', url: 'https://models.example/', title, creator, cover, license, license_label, sellable: false, downloads: null, imported_model_id: null, ip_flags: [] });
});

const data = { at, answers, recorded: { printers: recorded.printers, stats: recorded.stats }, found };
const text = JSON.stringify(data), bad = findPrivate(text);
if (bad.length) { console.error('Not written. This looks private:\n' + bad.join('\n')); process.exit(1); }
writeFileSync(join(out, 'data.json.gz'), gzipSync(text, { level: 9 }));
const used = new Set(Object.values(answers).map((a) => a.blob).filter(Boolean));
const extra = readdirSync(join(out, 'blobs')).filter((f) => !used.has(f));
console.log(Object.keys(answers).length, 'answers,', used.size, 'files,', Math.round(text.length / 1024), 'KB of data;', extra.length, 'files no longer used', extra.length ? `(remove by hand: ${extra.slice(0, 5).join(' ')}...)` : '');
