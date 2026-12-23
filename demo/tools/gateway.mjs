// One address for the throwaway stack while the demo's answers are recorded: the hub at /, the farm at /apps/farm,
// signed in as the demo visitor. Listens on this computer only.
// SPDX-License-Identifier: AGPL-3.0-or-later
import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { TYPES } from './types.mjs';

export { TYPES };

/** A file of a static build, or its index.html for a page's address. */
export function sendStatic(res, dir, path) {
  const clean = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
  let f = join(dir, clean);
  if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) f = join(dir, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
}

export function gateway({ hub, farm, hubBuild, farmBuild, cookie, record }) {
  const pass = (req, res, target, path, headers) => {
    const t = new URL(target), chunks = [];
    const up = http.request({ host: t.hostname, port: t.port, method: req.method, path, headers: { ...req.headers, ...headers, host: '127.0.0.1:8090', 'accept-encoding': 'identity' } }, (r) => {
      r.on('data', (c) => chunks.push(c)).on('end', () => {
        const body = Buffer.concat(chunks);
        record?.(req, r, body);
        const h = { ...r.headers }; delete h['set-cookie']; delete h['transfer-encoding'];
        res.writeHead(r.statusCode, { ...h, 'content-length': body.length }); res.end(body);
      });
    });
    up.on('error', (e) => { res.writeHead(502); res.end(String(e.message)); });
    req.pipe(up);
  };
  return http.createServer((req, res) => {
    const url = req.url, path = url.split('?')[0];
    if (path.startsWith('/apps/farm/api/')) return pass(req, res, farm, url.slice('/apps/farm'.length), { 'x-authentik-email': 'visitor@pebblefork.example', 'x-authentik-groups': 'owners', 'x-authentik-name': 'Demo visitor', 'x-ophq-gateway': process.env.OPHQ_GATEWAY_SECRET || '' });
    if (path === '/apps/farm' || path.startsWith('/apps/farm/')) return sendStatic(res, farmBuild, path.slice('/apps/farm'.length) || '/');
    if (/^\/(api|media|public|auth|account|\.well-known|pair|get-app|healthz)(\/|$)/.test(path)) return pass(req, res, hub, url, { cookie: `ahub=${cookie}` });
    return sendStatic(res, hubBuild, path);
  });
}
