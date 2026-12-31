// Records what the throwaway stack answers to every page of the demo, so that the demo needs no server.
// Opens every page and tab in Chromium through tools/gateway.mjs, then asks for each item's own answers.
//   node tools/capture.mjs <work dir> <new output dir>      writes capture.json, notes.json and blobs/ there
//   node tools/capture.mjs <work dir> serve                 only runs the gateway, to look around by hand
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gateway } from './gateway.mjs';
import { launch } from './chrome.mjs';

const work = resolve(process.argv[2]);
const root = new URL('../..', import.meta.url).pathname;
const serve = process.argv[3] === 'serve';
const out = serve ? null : resolve(process.argv[3]);
const answers = {}, failed = {};
if (out) mkdirSync(join(out, 'blobs'), { recursive: true });
export const keyOf = (url) => { const u = new URL(url, 'http://x'); for (const k of ['t', '_', 'ka', 'ts', 'v']) u.searchParams.delete(k); u.searchParams.sort(); const q = u.searchParams.toString(); return u.pathname + (q ? '?' + q : ''); };

function record(req, r, body) {
  if (serve) return;
  const key = keyOf(req.url);
  if (req.method !== 'GET') { failed[`${req.method} ${key}`] = `${r.statusCode} (not GET)`; return; }
  const type = (r.headers['content-type'] || '').split(';')[0];
  if (r.statusCode !== 200) { if (!answers[key]) failed[key] = `${r.statusCode} ${body.toString().slice(0, 160)}`; return; }
  delete failed[key];
  if (type === 'application/json') { answers[key] = { json: JSON.parse(body) }; return; }
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 16);
  writeFileSync(join(out, 'blobs', hash), body);
  answers[key] = { blob: hash, type, size: body.length };
}

const server = gateway({ hub: 'http://127.0.0.1:8080', farm: 'http://127.0.0.1:8081', hubBuild: join(root, 'frontend/build'), farmBuild: join(root, 'farm/web/build-demo'), cookie: readFileSync(join(work, 'hubcookie.txt'), 'utf8').trim(), record });
await new Promise((ok) => server.listen(8090, '127.0.0.1', ok));
const base = 'http://127.0.0.1:8090';
if (serve) { console.log(base); await new Promise(() => {}); }

export const PAGES = [
  ...['/', '/new', '/find', '/licenses', '/farm', '/farm?view=printers', '/farm?view=cameras', '/farm?view=queue', '/farm?view=filament', '/farm?view=timeline', '/farm?view=maintenance', '/farm?view=checks', '/slicing', '/slicing?tab=grid', '/slicing?tab=problems', '/slicing?tab=printers', '/slicing?tab=review', '/slicing?tab=plates',
    '/orders', '/quotes', '/inventory', '/planner', '/reports', '/sync', '/people', '/people?view=hub', '/connections', '/devices', ...['you', 'printing', 'slicing', 'costs', 'sensors', 'alerts', 'shop', 'accounts', 'keys', 'updates', 'installation'].map((t) => `/settings?tab=${t}`), '/alerts', '/models/1', '/models/13', '/models/16'],
  ...['', '/printers', '/printers/groups', '/printers/add', '/printers/1', '/printers/2', '/printers/3', '/printers/4', '/printers/5', '/printers/6', '/printers/1/camera', '/cameras', '/queue', '/filament', '/files', '/files/20', '/slicer', '/projects', '/statistics', '/reports', '/timelapses', '/genfilament'].map((p) => '/apps/farm/app' + p), '/crafts/laser'];

const browser = await launch();
const errors = [];
async function visit(path) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${path}: ${e.message.slice(0, 160)}`));
  try {
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2200);
    // Tabs and view switches on the page: each one asks for its own answers. Nothing else is pressed.
    const tabs = await page.$$('[role=tab]');
    for (const t of tabs.slice(0, 14)) { await t.click({ timeout: 900 }).catch(() => {}); await page.waitForTimeout(260); }
    await page.waitForTimeout(500);
  } catch (e) { errors.push(`${path}: ${e.message.slice(0, 160)}`); }
  await ctx.close();
}
const todo = process.env.PAGES ? process.env.PAGES.split(',') : [...PAGES];
await Promise.all(Array.from({ length: 10 }, async () => { for (let p; (p = todo.shift()); ) await visit(p); }));
await browser.close();

// Each item's own answers, from the lists just recorded.
const get = (p) => fetch(base + p).then((r) => r.arrayBuffer()).catch(() => {});
const E = '/apps/farm/api/engine/api/v1';
const want = new Set(), json = (k) => answers[k]?.json;
for (const k of Object.keys(answers)) { // the same question, asked about every item of its kind
  let m;
  if ((m = k.match(/^\/api\/models\/\d+(\/.*)?$/))) for (let i = 1; i <= 17; i++) want.add(`/api/models/${i}${m[1] || ''}`);
  if ((m = k.match(/^\/apps\/farm\/api\/engine\/api\/v1\/printers\/\d(\/.*)?$/))) for (let i = 1; i <= 6; i++) want.add(`${E}/printers/${i}${m[1] || ''}`);
  if ((m = k.match(/^\/apps\/farm\/api\/engine\/api\/v1\/library\/files\/\d+(\/.*)?$/))) for (const f of json(`${E}/library/files`) || []) want.add(`${E}/library/files/${f.id}${m[1] || ''}`);
  if ((m = k.match(/^\/apps\/farm\/api\/engine\/api\/v1\/projects\/\d+(\/.*)?$/))) for (let i = 1; i <= 5; i++) want.add(`${E}/projects/${i}${m[1] || ''}`);
}
const add = (base2, ...tails) => tails.forEach((t) => want.add(base2 + t));
const F = '/apps/farm/api', PRINTERS = ['H2D', 'MK4S', 'H3C', 'U1', 'H2C', 'P3C'];
add(E, '/firmware/updates', '/printers/catalog/mechanisms', '/inventory/locations', '/cloud/devices', '/maintenance/overview', '/maintenance/types', '/slicer/loaded-spools', '/printers/available-filaments', '/printers/out-of-service', '/alarms/summary', '/discovery/scan/status', '/discovery/printers',
  '/discovery/klipper/scan/status', '/discovery/klipper/printers', '/library/folders', '/library/stats', '/queue/stats?days=30', '/printer-groups/1', '/printer-groups/2', '/slicer/presets?refresh=true', '/print-log/?limit=500', '/archives/?limit=500', ...[7, 30, 90, 365].map((d) => `/archives/analysis/failures?period_days=${d}`));
add(F, '/health', '/pub/branding', '/pub/signup-info', '/link/printers', '/slicer/printers', '/camera/ice', ...PRINTERS.map((p) => `/slicer/compatible?printer=${p}`));
await get(`${E}/archives/?limit=500`);
for (const a of json(`${E}/archives/?limit=500`) || []) add(E, `/archives/${a.id}/thumbnail`);
for (let i = 1; i <= 21; i++) add(E, `/queue/${i}`, `/queue/${i}/preflight`);
for (let i = 1; i <= 6; i++) add(E, `/printers/${i}/print/objects`, `/printers/${i}/klipper/console?count=120`);
for (let i = 1; i <= 5; i++) add(E, `/projects/${i}`, `/projects/${i}/archives`, `/projects/${i}/queue`, `/projects/${i}/bom`, `/projects/${i}/versions`);
for (let i = 1; i <= 30; i++) { // the root's files, and the ones kept with project versions
  add(E, ...['', '/thumbnail', '/plates', '/gcode', '/download', '/filament-requirements?full_slots=true'].map((t) => `/library/files/${i}${t}`), ...[1, 2, 3].flatMap((n) => [`/library/files/${i}/plate-thumbnail/${n}`, `/library/files/${i}/filament-requirements?full_slots=true&plate_id=${n}`, `/library/files/${i}/gcode?plate=${n}`]));
}
add('/api', '/filaments/catalog', '/planner?include=all', '/planner?include=live', '/stores', '/stores/etsy', '/platform/shares?members=1', '/mobile/v1/plate-checks', '/mobile/v1/printers', '/mobile/v1/queue', '/alerts?state=all', '/farm/jobs?limit=200', '/setup/v1/status', '/farm/alarms?state=all', '/farm/alarms?state=active', '/designers', '/grants',
  ...[7, 14, 30, 60, 90, 180, 365].flatMap((d) => [`/reports/farm?days=${d}`, `/reports/filament?days=${d}`, `/reports/profit?days=${d}`, ...['models', 'printers', 'profit', 'reasons'].map((k) => `/reports/${k}.csv?days=${d}`)]),
  ...PRINTERS.flatMap((p) => ['', '/loaded', '/nozzles', '/filament-paths', '/plate'].map((t) => `/mobile/v1/printers/${p}${t}`)));
for (let i = 1; i <= 8; i++) add('/api', `/quotes/${i}/preview/preview_plate_1.png`, `/quotes/${i}/model`, `/alerts/${i}`);
for (let i = 1; i <= 17; i++) add('/api', `/models/${i}/delete-check`, `/models/${i}/order-price?quantity=1`, `/models/${i}/evidence`);
for (let i = 1; i <= 60; i++) { for (const z of ['thumb', 'large', 'original']) want.add(`/media/${i}/${z}`); add('/api', `/jobs/${i}`); }
for (let i = 1; i <= 80; i++) for (let n = 1; n <= 3; n++) add('/api', `/slice-results/${i}/preview/preview_plate_${n}.png`);
await get('/api/farm');
for (const j of json('/api/farm')?.queue || []) add('/api', `/farm/jobs/${j.id}/preflight`, `/farm/jobs/${j.id}/filament?all_printers=true`, `/farm/jobs/${j.id}/filament?all_printers=false`);
const more = [...want].filter((k) => !answers[k]);
await Promise.all(Array.from({ length: 12 }, async () => { for (let p; (p = more.shift()); ) await get(p); }));
server.close();
writeFileSync(join(out, 'capture.json'), JSON.stringify({ at: Date.now(), answers }));
writeFileSync(join(out, 'notes.json'), JSON.stringify({ failed, errors }, null, 1));
console.log(Object.keys(answers).length, 'answers;', Object.keys(failed).length, 'not answered;', errors.length, 'page errors');
process.exit(0);
