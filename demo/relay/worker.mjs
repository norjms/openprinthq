// The demo on Cloudflare: its files, the mailbox (relay.mjs) and the search of Thingiverse (find.mjs), each in one
// Durable Object. No other binding, and no address of home. Two secrets: the home program's key and the App Token.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Finder } from './find.mjs';
import { Relay } from './relay.mjs';
import { HEADERS } from './headers.mjs';

export class Mailbox {
  constructor(ctx, env) {
    const s = ctx.storage;
    this.relay = new Relay({ list: async () => [...(await s.list({ prefix: 's:', limit: 400 })).values()], put: (id, v) => s.put('s:' + id, v), delete: (id) => s.delete('s:' + id) }, env.FEED_KEY);
    this.finder = new Finder(env.THINGIVERSE_TOKEN, { days: { get: () => s.get('searches'), put: (v) => s.put('searches', v) } });
  }
  fetch(req) { return (new URL(req.url).pathname.startsWith('/find/') ? this.finder : this.relay).handle(req, req.headers.get('x-demo-ip') || ''); }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), own = url.pathname.match(/^\/(feed|find)\//)?.[1];
    if (own) {
      const h = new Headers(req.headers);
      h.set('x-demo-ip', req.headers.get('cf-connecting-ip') || ''); h.set('x-demo-host', url.host);
      return env.MAILBOX.get(env.MAILBOX.idFromName(own === 'feed' ? 'demo' : 'find')).fetch(new Request(req, { headers: h }));
    }
    // A page opened by its address: the hub's, the farm's or the laser app's one page. Anything else is not here.
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('This is only a demo.', { status: 405 });
    if (/\.\w{2,5}$/.test(url.pathname) || /^\/(apps\/farm\/)?(api|media|auth|hooks|public)\//.test(url.pathname)) return new Response('Not in the demo.', { status: 404 });
    const app = url.pathname.match(/^\/apps\/(farm|laser)(\/|$)/)?.[1], page = await env.ASSETS.fetch(new URL(app ? `/apps/${app}/` : '/', url));
    const r = new Response(page.body, page);
    for (const [k, v] of Object.entries(HEADERS)) r.headers.set(k, v);
    return r;
  }
};
