// The camera switch: one page on the home network. It shows exactly the pictures the demo has and turns them off, all
// at once or one by one. SPDX-License-Identifier: AGPL-3.0-or-later
import http from 'node:http';

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Demo cameras</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;margin:2rem auto;max-width:1100px;padding:0 1rem}h1{font-size:1.4rem;margin:0 0 .3rem}button{font:inherit;padding:.6rem 1.1rem;border-radius:8px;border:1px solid #8886;cursor:pointer}
#all{font-weight:600;color:#fff;background:#b3261e;border:0}#all.off{background:#1b7f3b}#cams{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:1rem;margin-top:1.5rem}figure{margin:0;border:1px solid #8884;border-radius:10px;overflow:hidden}
img,.none{display:grid;place-items:center;width:100%;aspect-ratio:16/9;object-fit:cover;background:#8882}figcaption{display:flex;justify-content:space-between;align-items:center;padding:.6rem .8rem}</style>
<h1>Cameras on the public demo</h1><p id="say">Loading.</p><button id="all" hidden></button><div id="cams"></div>
<script>
const $=(s)=>document.querySelector(s);let d=null;
const set=async(change)=>{const r=await fetch('switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(change)});if(!r.ok)alert('That did not work. Look at the pictures below: they are what visitors see.');await load()};
async function load(){d=await(await fetch('state')).json();$('#all').hidden=false;$('#all').textContent=d.cameras?'Turn all cameras off':'Turn cameras on';$('#all').className=d.cameras?'':'off';{const next=!d.cameras;$('#all').onclick=()=>set({all:next})}
$('#say').textContent=(d.cameras?'Visitors can see the pictures below, a new one every 10 seconds, and only while someone is watching.':'Cameras are off. Visitors see a plain "camera off" picture.')+(d.trouble?' Trouble: '+d.trouble+'.':'');
$('#cams').replaceChildren(...d.printers.map((p)=>{const f=document.createElement('figure'),on=d.cameras&&!d.off.includes(p.n);const i=document.createElement(p.frame&&on?'img':'div');if(p.frame&&on){i.src='frame/'+p.n+'?'+Date.now();i.alt=p.name}else{i.className='none';i.textContent=on?'No picture right now':'Off'}
const c=document.createElement('figcaption'),n=document.createElement('span'),b=document.createElement('button');n.textContent=p.name;b.textContent=on?'Turn off':'Turn on';b.disabled=!d.cameras;b.onclick=()=>set({camera:p.n,on:!on});c.append(n,b);f.append(i,c);return f}))}
load();setInterval(load,10000);
</script>`;

/** Reached by an IP address or a name on the list. Another name that leads here is a web page trying to pass for this one. */
const known = (host, names) => { const h = String(host || '').replace(/:\d+$/, '').toLowerCase(); return h === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:]+\]$/.test(h) || names.includes(h); };

export function switchPage(feeder, box, names = []) {
  names = names.map((n) => n.trim().toLowerCase()).filter(Boolean);
  return http.createServer(async (req, res) => {
    const say = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }); res.end(body); };
    try {
      const path = req.url.split('?')[0];
      if (!known(req.headers.host, names)) return say(403, '{}');
      if (req.method === 'GET' && path === '/') return say(200, PAGE, 'text/html; charset=utf-8');
      if (req.method === 'GET' && path === '/healthz') return say(200, '{"ok":true}');
      if (req.method === 'GET' && path === '/state') {
        const off = box.off, list = new Map([...feeder.map].map(([name, n]) => [n, name.split('.')[0].toUpperCase()]));
        return say(200, JSON.stringify({ cameras: box.cameras(), off, trouble: feeder.trouble, watched: feeder.watched, printers: [...list].map(([n, name]) => ({ n, name, frame: feeder.frames.has(n) })) }));
      }
      const m = req.method === 'GET' && path.match(/^\/frame\/(\d{1,2})$/);
      if (m) { const f = feeder.frames.get(Number(m[1])); return f ? say(200, f.bytes, 'image/jpeg') : say(404, '{}'); }
      if (req.method === 'POST' && path === '/switch') {
        // Only this page may use it: a page elsewhere cannot send JSON here without being asked first, and the origin must match.
        if (!/^application\/json\b/.test(req.headers['content-type'] || '') || !req.headers.origin || new URL(req.headers.origin).host !== req.headers.host) return say(403, '{}');
        let t = ''; for await (const c of req) { t += c; if (t.length > 2000) return say(413, '{}'); }
        const change = JSON.parse(t);
        let ok = true;
        try { box.turn(change && typeof change === 'object' ? change : {}); } catch { ok = false; }
        try { await feeder.switched(); } catch { ok = false; }                                  // tried again at every round
        feeder.wake?.();
        if (!ok) return say(502, '{}');
        return say(200, '{"ok":true}');
      }
      return say(404, '{}');
    } catch { return say(400, '{}'); }
  });
}
