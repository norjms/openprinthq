// Runs the built demo on one computer: for looking at it before it is public, and for the tests. The same files, the
// same mailbox and the same refusals as on Cloudflare. Without https there are no service workers, so a --preview build
// is answered here by the same sim.js, shared by everyone who looks.
//   PORT=8788 FEED_KEY=... node serve.mjs [dist folder]       SPDX-License-Identifier: AGPL-3.0-or-later
import http from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Finder } from './relay/find.mjs';
import { Relay } from './relay/relay.mjs';
import { cameraSign, createSim } from './src/sim.js';
import { TYPES } from './tools/types.mjs';

export async function serve({ dist, port = 0, host = '127.0.0.1', key = '', clock = Date.now, token = '', ask }) {
  const root = resolve(dist), held = new Map();
  const relay = new Relay({ list: async () => [...held.values()], put: async (id, v) => held.set(id, v), delete: async (id) => held.delete(id) }, key, clock);
  const finder = new Finder(token, { clock, ...(ask ? { ask } : {}) });
  const { HEADERS } = await import(pathToFileURL(join(root, '../dist-worker/headers.mjs'))).catch(() => import('./dist-worker/headers.mjs'));
  const dataFile = readdirSync(join(root, 'demo')).find((f) => /^data-\w+\.json$/.test(f));
  let sim = null;
  const MINE = /^\/(apps\/farm\/)?(api|media|public|hooks|auth|account|oauth|\.well-known|healthz|pair|get-app)(\/|$)/;
  const file = (res, name, headers = {}, status = 200) => { res.writeHead(status, { ...HEADERS, 'content-type': TYPES[extname(name)] || 'application/octet-stream', ...headers }); res.end(readFileSync(join(root, name))); };
  const server = http.createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(req.url.split('?')[0]), chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 6_500_000) { res.writeHead(413); return res.end(); } chunks.push(c); }
      const body = Buffer.concat(chunks);
      if (/^\/(feed|find)\//.test(path)) {
        const h = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['connection', 'transfer-encoding', 'content-length', 'expect', 'upgrade'].includes(k)) h.set(k, v);
        h.set('x-demo-host', req.headers.host || '');
        const r = await (path.startsWith('/find/') ? finder : relay).handle(new Request(`http://demo${req.url}`, { method: req.method, headers: h, ...(size ? { body } : {}) }), req.socket.remoteAddress);
        res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
      }
      if (MINE.test(path)) {
        if (/^\/auth\//.test(path) && req.method === 'GET') { res.writeHead(302, { location: '/' }); return res.end(); }
        sim ||= createSim(JSON.parse(readFileSync(join(root, 'demo', dataFile))));
        const now = clock(), feed = relay.state && now - relay.at < 90_000 ? { state: relay.state, at: relay.at } : null;
        relay.watchedAt = now;
        if (req.method === 'GET' && path === '/api/sources/search' && /[?&]platform=thingiverse(&|$)/.test(req.url)) {
          const x = await finder.handle(new Request(`http://demo/find/thingiverse?${req.url.split('?')[1]}`), req.socket.remoteAddress);
          if (x.ok) { res.writeHead(200, Object.fromEntries(x.headers)); return res.end(await x.text()); }
        }
        let r = sim.handle({ method: req.method, url: req.url, body: /json/.test(req.headers['content-type'] || '') ? body.toString() : null }, { now, feed });
        if (r.blob) return file(res, `demo/files/${r.blob}`, r.headers);
        if (r.feed) { const p = relay.pictures.get(`${r.feed}/${r.n}`); if (p) { res.writeHead(200, { ...r.headers, 'content-type': p.bytes[0] === 0xff ? 'image/jpeg' : 'image/webp' }); return res.end(Buffer.from(p.bytes)); } if (r.feed !== 'cam') { res.writeHead(404); return res.end(); } r = cameraSign('starting', r.n); }
        res.writeHead(r.status, { 'cache-control': 'no-store', ...r.headers }); return res.end(r.body);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('This is only a demo.'); }
      const clean = normalize(path).replace(/^[/\\]+/, ''), f = join(root, clean);
      if (clean && f.startsWith(root + '/') && existsSync(f) && statSync(f).isFile()) return file(res, clean, clean.endsWith('laser/healthz') ? { 'content-type': 'application/json' } : {});
      if (/\.\w{2,5}$/.test(path)) { res.writeHead(404); return res.end('Not in the demo.'); }
      const app = path.match(/^\/apps\/(farm|laser)(\/|$)/)?.[1];
      return file(res, app ? `apps/${app}/index.html` : 'index.html');
    } catch (e) { res.writeHead(400); res.end('Not in the demo.'); }
  });
  await new Promise((ok) => server.listen(port, host, ok));
  return { server, relay, held, url: `http://${host}:${server.address().port}` };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await serve({ dist: process.argv[2] || new URL('dist-preview', import.meta.url).pathname, port: Number(process.env.PORT || 8788), host: process.env.HOST || '0.0.0.0', key: process.env.FEED_KEY || '', token: process.env.THINGIVERSE_TOKEN || '' });
  console.log(`Demo on port ${s.server.address().port}`);
}
