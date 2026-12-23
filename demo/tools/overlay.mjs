// In front of the throwaway engine while the demo's answers are recorded: its printers look connected and
// idle, so that every page can be opened. The engine's own answer goes along as demo_base: freeze.mjs keeps that one,
// and what a visitor sees comes from the live feed only. Everything else goes straight through.
// node tools/overlay.mjs [port] [engine url]     SPDX-License-Identifier: AGPL-3.0-or-later
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { engineStatus } from '../src/live.js';

const recorded = JSON.parse(readFileSync(new URL('../seed/recorded.json', import.meta.url)));

export function overlay(engineUrl) {
  const target = new URL(engineUrl);
  return http.createServer((req, res) => {
    const path = req.url.split('?')[0];
    const one = path.match(/^\/api\/v1\/printers\/(\d+)(\/status)?\/?$/);
    const mine = req.method === 'GET' && (one || /^\/api\/v1\/printers\/?$/.test(path));
    const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, host: target.host, ...(mine ? { 'accept-encoding': 'identity' } : {}) } }, (r) => {
      if (!mine || r.statusCode !== 200) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
      const chunks = [];
      r.on('data', (c) => chunks.push(c)).on('end', () => {
        let d = JSON.parse(Buffer.concat(chunks));
        if (one?.[2]) d = { ...engineStatus(d, Number(one[1]), { status: recorded.status[one[1]] }), demo_base: d };
        else for (const p of Array.isArray(d) ? d : [d]) p.is_active = true;
        const b = Buffer.from(JSON.stringify(d));
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': b.length }); res.end(b);
      });
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
}
if (process.argv[1] === new URL(import.meta.url).pathname) overlay(process.argv[3] || 'http://127.0.0.1:8000').listen(Number(process.argv[2] || 8001), '127.0.0.1');
