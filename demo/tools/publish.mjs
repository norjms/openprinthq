// Puts the built demo on Cloudflare, or takes it off. Runs in the image's "publish" target; use demo/publish.sh.
//   trial    a copy of its own at a workers.dev address, for a last look; no live status goes there and the real one is
//            left alone. trial-off removes it.
//   live     at demo.openprinthq.com, and the workers.dev address off
//   offline  takes demo.openprinthq.com away; the mailbox and its waiting suggestions stay, and "live" brings it back
// CLOUDFLARE_API_TOKEN: may edit Workers. FEED_KEY_FILE: the mailbox's key, and on a second line the Thingiverse App
// Token when there is one. None is ever printed, and nothing goes online while a file of the site holds one of them.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';

const NAME = 'openprinthq-demo', HOST = 'demo.openprinthq.com', what = process.argv[2], API = 'https://api.cloudflare.com/client/v4';
const call = async (path, method = 'GET') => {
  const r = await fetch(API + path, { method, headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` } });
  if (method === 'DELETE' && r.ok) return null;
  const d = await r.json(); if (!d.success) throw new Error(`Cloudflare refused ${method} ${path.split('?')[0].replace(/[0-9a-f]{32}/g, '#')}: ${d.errors?.map((e) => e.message).join(', ')}`);
  return d.result;
};
const account = (await call('/accounts'))[0].id;
const mine = (await call(`/accounts/${account}/workers/domains?hostname=${HOST}`)).filter((d) => d.hostname === HOST);
if (mine.some((d) => d.service !== NAME)) throw new Error(`${HOST} belongs to something else (${mine[0].service}). Nothing changed.`);

if (what === 'offline') {
  for (const d of mine) await call(`/accounts/${account}/workers/domains/${d.id}`, 'DELETE');
  console.log(mine.length ? `${HOST} is off.` : `${HOST} was already off.`); process.exit(0);
}
const TRIAL = `${NAME}-trial`;
if (what === 'trial-off') { await call(`/accounts/${account}/workers/scripts/${TRIAL}?force=true`, 'DELETE'); console.log('The trial copy is gone.'); process.exit(0); }
if (what !== 'trial' && what !== 'live') { console.error('publish.sh trial | trial-off | live | offline'); process.exit(2); }

const [key, token = ''] = readFileSync(process.env.FEED_KEY_FILE, 'utf8').trim().split('\n');
if (key.length < 32) throw new Error('the mailbox key is too short');
const files = (d) => readdirSync(d).flatMap((n) => (statSync(`${d}/${n}`).isDirectory() ? files(`${d}/${n}`) : [`${d}/${n}`]));
for (const f of [...files('/app/dist'), ...files('/app/dist-worker')]) { const b = readFileSync(f); for (const s of [key, token, process.env.CLOUDFLARE_API_TOKEN]) if (s && b.includes(s)) throw new Error(`${f} holds a key. Nothing changed.`); }
writeFileSync('/tmp/secrets.json', JSON.stringify({ FEED_KEY: key, ...(token ? { THINGIVERSE_TOKEN: token } : {}) }), { mode: 0o600 });
// Without comments it is JSON. A trial has the workers.dev address and no other.
const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
if (what === 'trial') { config.name = TRIAL; delete config.routes; config.workers_dev = true; }
Object.assign(config, { main: '/app/dist-worker/worker.mjs', assets: { ...config.assets, directory: '/app/dist' }, account_id: account }); delete config.$schema;
writeFileSync('/tmp/wrangler.json', JSON.stringify(config));
const r = spawnSync('wrangler', ['deploy', '--config', '/tmp/wrangler.json', '--secrets-file', '/tmp/secrets.json'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
