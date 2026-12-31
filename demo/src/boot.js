// Loaded first on every page of the demo: starts the service worker, says plainly that this is a demo, shows a popup
// when something would have reached a printer, a store or an account, and has the suggestion button.
// SPDX-License-Identifier: AGPL-3.0-or-later
(() => {
  const NO = __REFUSALS__, RESET = 4 * 3600e3, SOURCE = 'https://github.com/norjms/openprinthq';
  const PAGE = document.currentScript?.dataset.page, root = document.documentElement, el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

  // A first visit straight to a farm page gets the hub's page: Cloudflare knows only one page for an address it has no
  // file for. The service worker knows both, so load again once it is there.
  const wrong = (PAGE === 'farm') !== /^\/apps\/farm(\/|$)/.test(location.pathname) && PAGE;
  if (wrong) root.style.visibility = 'hidden';

  // For some seconds after an update Cloudflare may answer for a script it does not have yet with the page instead, and
  // nothing would show. Load again then, up to three times.
  const missing = (m) => /dynamically imported module|importing a module script|not a valid JavaScript MIME/i.test(m || '');
  let again = false;
  const retry = () => {
    const n = +sessionStorage.getItem('demo-again') || 0; if (again || n >= 3) return;
    again = true; sessionStorage.setItem('demo-again', n + 1); setTimeout(() => location.reload(), 2000 * (n + 1));
  };
  setTimeout(() => { if (!again && document.querySelector('nav, h1')) sessionStorage.removeItem('demo-again'); }, 15000);
  addEventListener('load', () => setTimeout(() => { if (started && !document.querySelector('nav, h1')) retry(); }, 5000)); // the page's own router keeps some of these to itself
  addEventListener('unhandledrejection', (e) => { if (missing(e.reason?.message)) retry(); });
  addEventListener('error', (e) => { const u = e.target?.src || (e.target?.rel === 'modulepreload' && e.target.href); if (missing(e.message) || (u && e.target.tagName !== 'IMG' && new URL(u, location.href).origin === location.origin && /\.js$/.test(u))) retry(); }, true);

  // Camera pictures are never kept, not even in this browser.
  const put = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (typeof v === 'string' && v.includes('data:image')) return; return put.call(this, k, v); };

  // A camera came on or went off: load its pictures again now, wherever they are on the page.
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
    const gone = e.data?.demoCameras; if (!Array.isArray(gone)) return;
    for (const i of document.images) {
      const u = new URL(i.currentSrc || i.src || 'about:blank', location.href), n = u.pathname.match(/\/printers\/(\d+)\/camera\/snapshot$/)?.[1] || (/\/cameras\/frame\.jpeg$/.test(u.pathname) && u.searchParams.get('src')?.slice(1));
      if (n && gone.includes(+n)) { u.searchParams.set('again', Date.now()); const next = new Image(), was = i.src; next.onload = () => { if (i.src === was) i.src = next.src; }; next.src = u.pathname + u.search; } // loaded first, so nothing goes blank
    }
  });

  // ---- requests wait until the service worker answers them ----
  const canWork = 'serviceWorker' in navigator && window.isSecureContext, previewOnly = __PREVIEW__;
  let started = !canWork, ready;
  if (canWork) {
    ready = (async () => {
      const reg = await navigator.serviceWorker.register('/sw.js', { type: 'module', updateViaCache: 'none' });
      const within = (ms, p) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);
      const taken = new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));
      // Here before: the worker may be the one of an older version, whose data is gone. Wait for this version's.
      if (navigator.serviceWorker.controller) { await within(4000, reg.update().catch(() => {})); if (reg.installing || reg.waiting || reg.active !== navigator.serviceWorker.controller) await within(6000, taken); }
      if (!navigator.serviceWorker.controller) {
        await within(6000, taken);
        // A forced reload loads the page past the worker; an ordinary one brings it back.
        if (!navigator.serviceWorker.controller) { const k = 'demo-reloaded'; if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, '1'); location.reload(); await new Promise(() => {}); } throw new Error('no worker'); }
      }
      if (wrong && !sessionStorage.getItem('demo-other')) { sessionStorage.setItem('demo-other', '1'); location.reload(); await new Promise(() => {}); }
      sessionStorage.removeItem('demo-other'); sessionStorage.removeItem('demo-reloaded');
      root.style.visibility = ''; started = true;
    })();
  } else ready = previewOnly ? Promise.resolve() : Promise.reject(new Error('no worker'));
  ready.catch(() => { root.style.visibility = ''; fail(); });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (...a) => { if (!started) await ready; const r = await realFetch(...a); noticed(r.headers.get('x-ophq-demo')); known(r.headers.get('x-ophq-live')); return r; };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...a) { this.addEventListener('load', () => { noticed(this.getResponseHeader('x-ophq-demo')); known(this.getResponseHeader('x-ophq-live')); }); return open.apply(this, a); };

  // ---- the popup ----
  let lastTouch = 0, box = null;
  for (const t of ['pointerdown', 'keydown', 'drop', 'change']) addEventListener(t, () => { lastTouch = Date.now(); }, true);
  function noticed(kind) { if (kind && NO[kind] && Date.now() - lastTouch < 8000) popup(...NO[kind]); }
  function dialog(title, ...body) {
    box?.close(); const from = document.activeElement;
    const d = el('dialog', { className: 'ophq-demo-dialog' }), h = el('h2', { textContent: title, id: 'ophq-demo-title' });
    d.setAttribute('aria-labelledby', 'ophq-demo-title'); d.append(h, ...body); document.body.append(d);
    d.addEventListener('close', () => { d.remove(); if (box === d) box = null; from?.focus?.(); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    box = d; d.showModal(); return d;
  }
  function popup(title, text) {
    if (box?.classList.contains('ophq-demo-form')) return;
    const ok = el('button', { type: 'button', className: 'ophq-demo-main', textContent: 'OK' });
    const d = dialog(title, el('p', { textContent: text }), el('div', { className: 'ophq-demo-row' }, ok));
    ok.onclick = () => d.close(); ok.focus();
  }
  window.ophqDemoPopup = (kind) => NO[kind] && popup(...NO[kind]);

  // Links out to the made-up shops and part lists go nowhere, so say so.
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]'); if (!a) return;
    const u = new URL(a.href, location.href);
    if (/\.example$/.test(u.hostname) || /(^|\.)(admin\.shopify\.com|etsy\.com)$/.test(u.hostname)) { e.preventDefault(); e.stopPropagation(); popup(...NO.store); }
    else if (u.origin === location.origin && /^\/apps\/(?!(farm|laser)(\/|$))|^\/auth\/|^\/manage(\/|$)/.test(u.pathname)) { e.preventDefault(); e.stopPropagation(); popup(...NO.account); }
  }, true);
  // No files from visitors: a file is refused before the page reads it. Laser Crafting is the one exception: it opens
  // the file in this tab and sends it nowhere (tools/walk.mjs checks that).
  if (PAGE !== 'laser') {
    const stopFile = (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.type !== 'dragover') popup(...NO.upload); };
    addEventListener('click', (e) => { const i = e.target.closest?.('input[type=file]') || e.target.closest?.('label')?.querySelector('input[type=file]'); if (i) stopFile(e); }, true);
    addEventListener('change', (e) => { if (e.target?.type === 'file') { e.target.value = ''; stopFile(e); } }, true);
    addEventListener('drop', (e) => { if (e.dataTransfer?.types?.includes('Files')) stopFile(e); }, true);
    addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } }, true);
    const press = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type === 'file') return popup(...NO.upload); return press.call(this); };
  }

  // Minutes after a new version goes online a page can ask for a file that this corner of the network doesn't have yet,
  // which leaves it blank. Opening it once more is enough.
  const late = (e) => { if (!/dynamically imported module|Importing a module script failed/i.test(String((e.reason || e.error)?.message || e.message))) return; try { if (sessionStorage.ophqLate) return; sessionStorage.ophqLate = '1'; } catch { return; } setTimeout(() => location.reload(), 1500); };
  addEventListener('error', late); addEventListener('unhandledrejection', late); setTimeout(() => { try { delete sessionStorage.ophqLate; } catch {} }, 60000);

  // ---- the bar at the bottom right: what this is, when it goes back, and feedback ----
  let foot = null, unknown = null;
  function bar() {
    if (foot?.isConnected) return;
    const left = el('span', { className: 'ophq-demo-left' }), time = () => { const m = Math.ceil((RESET - (Date.now() % RESET)) / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
    const tick = () => { left.replaceChildren(el('span', { className: 'ophq-demo-wide', textContent: 'Your changes are cleared in ' }), el('span', { className: 'ophq-demo-short', textContent: 'Changes cleared in ' }), el('b', { textContent: time() })); };
    tick(); setInterval(tick, 20000);
    const say = el('button', { type: 'button', className: 'ophq-demo-say', textContent: 'Send feedback or ask' }); say.onclick = suggest;
    const what = el('div', { className: 'ophq-demo-what' }, el('strong', {}, el('span', { className: 'ophq-demo-wide', textContent: 'This is a demo with example data' }), el('span', { className: 'ophq-demo-short', textContent: 'Demo with example data' })), left);
    foot = el('div', { className: 'ophq-demo-foot' }, el('aside', { className: 'ophq-demo-bar', ariaLabel: 'About this demo' }, what, el('a', { href: SOURCE, target: '_blank', rel: 'noopener', textContent: 'Source code' }), say));
    if (unknown) foot.prepend(unknown);
    document.body.append(foot);
    // The page leaves room for it (boot.css), so it never lies over a row, a button or a popup.
    new ResizeObserver(() => root.style.setProperty('--ophq-demo-foot', `${foot.offsetHeight}px`)).observe(foot);
    if (bar.watching) return;
    bar.watching = true;
    let was = Math.floor(Date.now() / RESET);
    setInterval(() => { const is = Math.floor(Date.now() / RESET); if (is !== was) { was = is; if (!box) location.reload(); } }, 15000);
  }
  // Answers about the printers say whether the live feed is there. When it isn't, no printer can be shown, so say why.
  function known(v) {
    if (v === '1') { unknown?.remove(); unknown = null; return; }
    if (v !== '0' || unknown) return;
    unknown = el('p', { className: 'ophq-demo-unknown', textContent: "Live printer status isn't available right now, so every printer shows as offline. It comes back by itself." });
    unknown.setAttribute('role', 'status'); foot?.prepend(unknown);
  }
  // Laser Crafting: files made for the demo, for a visitor who has none.
  const LASER = [['Phone stand (.svg)', 'demo-phone-stand.svg'], ['Coaster set (.lac)', 'demo-coasters.lac']];
  function laser() {
    const drop = document.querySelector('#drop'), input = document.querySelector('#file'); if (!drop || !input) return;
    const open = async (name) => {
      const r = await realFetch(`/demo/laser/${name}`); if (!r.ok) return;
      const d = new DataTransfer(); d.items.add(new File([await r.blob()], name)); input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    drop.after(el('div', { className: 'ophq-demo-try' }, el('p', { textContent: 'No laser file at hand? Try one made for this demo:' }),
      el('div', {}, ...LASER.map(([label, name]) => Object.assign(el('button', { type: 'button', className: 'ah-btn ah-btn--sm', textContent: label }), { onclick: () => open(name) }))),
      el('small', { textContent: 'You can open your own file too. It is read in this browser tab and is not sent anywhere.' })));
  }
  function suggest() {
    const opened = Date.now(), id = (n) => 'ophq-s-' + n;
    const kind = el('select', { id: id('kind'), name: 'kind' }, ...[['suggestion', 'A suggestion'], ['question', 'A question'], ['problem', 'Something that did not work']].map(([v, t]) => el('option', { value: v, textContent: t })));
    const text = el('textarea', { id: id('text'), name: 'text', rows: 5, maxLength: 2000, required: true });
    const want = el('input', { id: id('want'), type: 'checkbox' });
    const mail = el('input', { id: id('mail'), name: 'email', type: 'email', maxLength: 200, autocomplete: 'email', placeholder: 'you@example.com' });
    const trap = el('input', { name: 'website', tabIndex: -1, autocomplete: 'off' });
    const wantRow = el('label', { className: 'ophq-demo-check' }, want, ' I would like an answer');
    const mailRow = el('div', { hidden: true }, el('label', { htmlFor: id('mail'), textContent: 'Your email' }), mail, el('small', { textContent: 'Used only to answer you. It is not shown to anyone else or added to a list.' }));
    const note = el('p', { className: 'ophq-demo-note' }); note.setAttribute('role', 'status');
    const send = el('button', { type: 'submit', className: 'ophq-demo-main', textContent: 'Send' }), no = el('button', { type: 'button', textContent: 'Cancel' });
    const show = () => { const q = kind.value === 'question' || want.checked; mailRow.hidden = !q; wantRow.hidden = kind.value === 'question'; mail.required = q; };
    kind.onchange = want.onchange = show;
    const form = el('form', { noValidate: false }, el('label', { htmlFor: id('kind'), textContent: 'What is it?' }), kind, el('label', { htmlFor: id('text'), textContent: 'Tell us' }), text, wantRow, mailRow,
      el('div', { className: 'ophq-demo-trap', ariaHidden: 'true' }, trap), el('small', { textContent: `Sent with the page you are on: ${location.pathname}` }), note, el('div', { className: 'ophq-demo-row' }, no, send));
    const d = dialog('Send feedback or ask', form); d.classList.add('ophq-demo-form'); show(); text.focus();
    no.onclick = () => d.close();
    form.onsubmit = async (e) => {
      e.preventDefault(); send.disabled = true; note.textContent = 'Sending...';
      try {
        const r = await realFetch('/feed/suggest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: kind.value, text: text.value, email: mailRow.hidden ? '' : mail.value, page: location.pathname, took: Date.now() - opened, website: trap.value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'It could not be sent just now. Please try again later.');
        const ok = el('button', { type: 'button', className: 'ophq-demo-main', textContent: 'Close' }); ok.onclick = () => d.close();
        form.replaceWith(el('p', { textContent: mailRow.hidden ? 'Thank you. Your suggestion is on its way to the people who make OpenPrintHQ.' : 'Thank you. It is on its way, and any answer comes to the email you gave.' }), el('div', { className: 'ophq-demo-row' }, ok)); ok.focus();
      } catch (x) { note.textContent = x.message === 'Failed to fetch' ? 'It could not be sent just now. Please try again later.' : x.message; send.disabled = false; }
    };
  }
  function fail() {
    const go = () => { const d = dialog('The demo could not start', el('p', { textContent: 'It runs inside your browser with a service worker, which private windows and some settings turn off. Open it in an ordinary window of a current browser.' })); d.querySelector('p').after(el('div', { className: 'ophq-demo-row' }, Object.assign(el('button', { type: 'button', className: 'ophq-demo-main', textContent: 'Try again' }), { onclick: () => location.reload() }))); };
    document.body ? go() : addEventListener('DOMContentLoaded', go);
  }
  const css = el('link', { rel: 'stylesheet', href: '/demo/boot.css' }); document.head.append(css); root.dataset.demo = '';
  const keep = () => { bar(); if (PAGE === 'laser') laser(); new MutationObserver(() => { if (!document.querySelector('.ophq-demo-bar')) bar(); }).observe(document.body, { childList: true }); };
  document.body ? keep() : addEventListener('DOMContentLoaded', keep);
})();
