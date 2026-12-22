// The demo on Cloudflare: its files, and the mailbox (relay.mjs) in one Durable Object. No other binding, no secret but
// the home program's key, and no address of home. SPDX-License-Identifier: AGPL-3.0-or-later
import { Relay } from './relay.mjs';
import { HEADERS } from './headers.mjs';

export class Mailbox {
  constructor(ctx, env) {
    const s = ctx.storage;
    this.relay = new Relay({ list: async () => [...(await s.list({ prefix: 's:', limit: 400 })).values()], put: (id, v) => s.put('s:' + id, v), delete: (id) => s.delete('s:' + id) }, env.FEED_KEY);
  }
  fetch(req) { return this.relay.handle(req, req.headers.get('x-demo-ip') || ''); }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/feed/')) {
      const h = new Headers(req.headers);
      h.set('x-demo-ip', req.headers.get('cf-connecting-ip') || ''); h.set('x-demo-host', url.host);
      return env.MAILBOX.get(env.MAILBOX.idFromName('demo')).fetch(new Request(req, { headers: h }));
    }
    // A page opened by its address: the hub's or the farm's one page. Anything else is not here.
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('This is only a demo.', { status: 405 });
    if (/\.\w{2,5}$/.test(url.pathname) || /^\/(apps\/farm\/)?(api|media|auth|hooks|public)\//.test(url.pathname)) return new Response('Not in the demo.', { status: 404 });
    const page = await env.ASSETS.fetch(new URL(/^\/apps\/farm(\/|$)/.test(url.pathname) ? '/apps/farm/' : '/', url));
    const r = new Response(page.body, page);
    for (const [k, v] of Object.entries(HEADERS)) r.headers.set(k, v);
    return r;
  }
};
