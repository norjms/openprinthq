/* One sign-in, in the browser (docs/sign-in.md). Every page of OpenPrintHQ loads this first: the hub, the farm, the
   model library, Laser Crafting and the installer. The server decides who is signed in; this makes a page that is
   already open agree with it.

   - The page asks GET /auth/session how long the sign-in lasts. Asking does not make it last longer.
   - When someone moves, types or taps, it says so (POST /auth/activity, at most once a minute), and only then the idle
     time starts over.
   - When the sign-in is over, the page empties itself at once, drops what it kept about printers and people, tells
     the other tabs, and goes to sign in, which comes back to this page.
   - A page shown again from the browser's memory (Back) stays hidden until the server says it may be seen.

   window.ophqSession: check() asks now; over() is for a page that was told 401; ask(what, next) is for one that was
   told 403 with Sign-In-Again: 1, a step that needs the password typed in the last minutes. It says so, and goes to
   type it and back to next, or to this page. */
(function () {
  'use strict';
  if (window.ophqSession) return;
  var parentHas = false;
  try { parentHas = window.parent !== window && !!window.parent.ophqSession; } catch (e) { /* another site's */ }
  if (parentHas) { window.ophqSession = window.parent.ophqSession; return; }   // a frame: the page around it does this

  // What its own messages stand on: the page's solid panel, a little darker, in the person's own colors too.
  var GROUND = window.CSS && CSS.supports && CSS.supports('color', 'rgb(from red r g b)')
    ? 'rgb(from var(--ah-solid-panel,#26343f) calc(r - 4) calc(g - 4) calc(b - 5))' : '#22303a';
  var EVERY = 30000, RENEW = 60000, WARN = 120;
  // Pages for people who are not signed in.
  var OPEN = /^\/(invite\/|setup$|pair|account\/password|get-app|authelia)/.test(location.pathname);
  var html = document.documentElement;
  var known = null;            // the last answer: { who, idleAt, endsAt } in this computer's own time
  var done = false, asking = null, asked = 0, renewed = 0, timer = null, bar = null;
  var waitingOut = false;      // another tab is signing out
  var nobodyHere = false;      // no hub answers on this address (the public demo, a page on its own): do nothing

  // What pages keep in the browser about printers, pictures and rights. Choices of how things look stay.
  var KEPT = /^(ahub_cam_|ahub_draft_|ophq_cam_(?!choice)|ophq_online_|ophq_relocate_at_|ophq-rights|pv_csrf_token$|pv_user$)/;
  function forget() {
    [window.localStorage, window.sessionStorage].forEach(function (s) {
      try {
        for (var i = s.length - 1; i >= 0; i--) if (KEPT.test(s.key(i))) s.removeItem(s.key(i));
      } catch (e) { /* storage off */ }
    });
  }

  var channel = null;
  try { channel = new BroadcastChannel('ophq-session'); } catch (e) { /* an old browser: each tab asks for itself */ }
  function tell(m) { try { if (channel) channel.postMessage(m); } catch (e) { /* closed */ } }

  function hide() { if (!OPEN) html.style.setProperty('visibility', 'hidden', 'important'); }
  function show() { if (!done) html.style.removeProperty('visibility'); }
  function here() { return location.pathname + location.search + location.hash; }

  // A page with unsaved changes asks before it is left. Not now: there is nobody to ask.
  window.addEventListener('beforeunload', function (e) { if (done) e.stopImmediatePropagation(); }, true);

  function over() {
    if (done) return;
    if (OPEN) { known = null; clearTimeout(timer); show(); return; }
    done = true;
    clearTimeout(timer);
    hide();
    forget();
    remember(here());
    tell({ over: true });
    window.onbeforeunload = null;
    try { window.stop(); } catch (e) { /* */ }
    // Frames and players let go of their connections with their elements.
    var media = document.querySelectorAll('iframe,video,img');
    for (var i = 0; i < media.length; i++) { try { media[i].removeAttribute('src'); media[i].srcObject = null; } catch (e) { /* */ } }
    if (document.body) document.body.textContent = '';
    document.title = 'OpenPrintHQ';
    if (window.opener && /[?&]window=1/.test(location.search)) { try { window.close(); } catch (e) { /* */ } }
    location.replace('/auth/login?next=' + encodeURIComponent(here()));
  }

  // The page this tab was on, for the sign-in page: signing in in another tab brings this one back too.
  function remember(page) {
    try { if (page) window.sessionStorage.setItem('ophq-back', page); else window.sessionStorage.removeItem('ophq-back'); }
    catch (e) { /* storage off */ }
  }

  function take(d, at) {
    if (!d.signed_in) { over(); return; }
    remember(null);
    if (known && known.who !== d.who) { known = null; tell({ who: d.who }); location.reload(); return; }
    known = { who: d.who, idleAt: d.idle_in == null ? null : at + d.idle_in * 1000,
              endsAt: d.ends_in == null ? null : at + d.ends_in * 1000 };
    if (!waitingOut) show();
    plan();
  }

  function call(method, path) {
    if (done || nobodyHere) return Promise.resolve();
    if (asking) return asking;
    var at = Date.now();
    asked = at;
    asking = fetch(path, { method: method, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) {
        // Not answering (503, a proxy's error page) is not signed out: ask again soon.
        if (r.status >= 500) return null;
        if (!r.ok || (r.headers.get('content-type') || '').indexOf('json') < 0) { nobodyHere = !known; return null; }
        return r.json().then(function (d) { nobodyHere = typeof d.signed_in !== 'boolean'; return nobodyHere ? null : d; });
      })
      .then(function (d) { asking = null; if (d) { tell({ state: d, at: at }); take(d, at); } else plan(); })
      .catch(function () { asking = null; plan(); });
    return asking;
  }
  function check() { return call('GET', '/auth/session'); }
  function renew() { renewed = Date.now(); return call('POST', '/auth/activity'); }

  function endAt() {
    if (!known) return null;
    return Math.min(known.idleAt == null ? Infinity : known.idleAt, known.endsAt == null ? Infinity : known.endsAt);
  }

  // Asks every so often, and right when the sign-in should end.
  function plan() {
    clearTimeout(timer);
    if (done || nobodyHere || (OPEN && !known)) return;
    var left = known ? endAt() - Date.now() : EVERY;
    warn();
    timer = setTimeout(tick, Math.max(500, Math.min(waitingOut ? 1000 : EVERY, left > 0 ? left + 250 : 2000)));
  }
  function tick() {
    if (known && Date.now() >= endAt()) hide();                // over by this computer's clock: ask, and show nothing
    if (Date.now() - asked < EVERY - 5000 && known && Date.now() < endAt() && !waitingOut) return plan();
    check();
  }

  function warn() {
    if (!known) return;
    var idle = known.idleAt == null ? Infinity : (known.idleAt - Date.now()) / 1000;
    var ends = known.endsAt == null ? Infinity : (known.endsAt - Date.now()) / 1000;
    var text = ends <= WARN * 2.5 ? 'Your sign-in ends in a few minutes. Save your work, then '
      : idle <= WARN && document.visibilityState === 'visible' ? 'Nothing has happened here for a while, so you will be signed out soon. Move the mouse or press a key to stay.' : '';
    if (!text) { if (bar) { bar.remove(); bar = null; } return; }
    if (!document.body) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483000;max-width:min(560px,92vw);' +
        'padding:12px 18px;border-radius:12px;background:' + GROUND + ';color:#e8eef2;border:1px solid rgba(255,255,255,.18);' +
        'box-shadow:0 10px 30px rgba(0,0,0,.45);font:14px/1.45 var(--ah-font-sans,Manrope,system-ui,sans-serif)';
      document.body.appendChild(bar);
    }
    bar.textContent = text;
    if (ends <= WARN * 2.5) {
      var a = document.createElement('a');
      a.href = '#';
      a.textContent = 'sign in again.';
      a.style.cssText = 'color:inherit;text-decoration:underline';
      a.onclick = function (e) { e.preventDefault(); again(); };
      bar.appendChild(a);
    }
  }

  function again(next) {
    remember(location.pathname);           // Cancel, where the password is asked, comes back here
    location.href = '/auth/login?again=1&next=' + encodeURIComponent(next || here());
  }

  // "Sign in again to add a phone": the same question in every part of OpenPrintHQ.
  function el(tag, css, text) { var e = document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; return e; }
  function ask(what, next) {
    if (done || document.getElementById('ophq-again')) return;
    var before = document.activeElement;
    var back = el('div', 'position:fixed;inset:0;z-index:2147483001;display:grid;place-items:center;padding:20px;background:rgba(8,12,16,.6)');
    back.id = 'ophq-again';
    var box = el('div', 'max-width:460px;width:100%;box-sizing:border-box;padding:24px;border-radius:18px;background:' + GROUND + ';color:#e8eef2;' +
      'border:1px solid rgba(255,255,255,.16);box-shadow:0 24px 70px rgba(0,0,0,.55);font:15px/1.5 var(--ah-font-sans,Manrope,system-ui,sans-serif)');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'ophq-again-title');
    var title = el('h2', 'margin:0 0 8px;font:500 19px/1.3 var(--ah-font-display,Sora,system-ui,sans-serif);color:inherit', (what || 'Sign in again').replace(/\.$/, ''));
    title.id = 'ophq-again-title';
    var text = el('p', 'margin:0 0 20px;color:#b9c6cf', 'This gives a person or a device access to OpenPrintHQ, so it needs your password first. ' +
      'You come right back here, and it is not asked again for 10 minutes.');
    var row = el('div', 'display:flex;justify-content:flex-end;gap:10px');
    var button = 'font:inherit;font-weight:600;padding:9px 16px;border-radius:10px;cursor:pointer;';
    var no = el('button', button + 'background:transparent;color:inherit;border:1px solid rgba(255,255,255,.28)', 'Not now');
    var yes = el('button', button + 'background:var(--ah-accent-fill,var(--ah-accent,#8fd3ff));color:var(--ah-on-accent,#1d2a34);border:1px solid transparent', 'Sign in again');
    no.type = yes.type = 'button';
    function close() { back.remove(); try { if (before) before.focus(); } catch (e) { /* gone */ } }
    no.onclick = close;
    yes.onclick = function () { yes.disabled = true; again(next); };
    back.onclick = function (e) { if (e.target === back) close(); };
    back.onkeydown = function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }
    };
    row.append(no, yes); box.append(title, text, row); back.append(box);
    document.body.appendChild(back);
    yes.focus();
  }

  // Someone is there: the mouse, a key or a finger, on this page or in a frame of ours, such as a desktop app.
  function someone(e) {
    if (done || (e && e.isTrusted === false)) return;
    if (known && Date.now() >= endAt()) { hide(); check(); return; }      // too late: the server decides
    var idle = known && known.idleAt != null ? known.idleAt - Date.now() : Infinity;
    if (known && Date.now() - renewed >= (idle < WARN * 1000 ? 5000 : RENEW)) renew();
  }
  var INPUT = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
  function listen(w) {
    try {
      if (w.__ophqHeard) return;
      w.__ophqHeard = true;
      INPUT.forEach(function (n) { w.addEventListener(n, someone, { capture: true, passive: true }); });
      w.document.addEventListener('load', function (e) { if (e.target && e.target.tagName === 'IFRAME') frame(e.target); }, true);
      var inside = w.document.querySelectorAll('iframe');
      for (var i = 0; i < inside.length; i++) frame(inside[i]);
    } catch (e) { /* another site's */ }
  }
  function frame(f) { try { if (f.contentWindow) listen(f.contentWindow); } catch (e) { /* another site's */ } }
  listen(window);

  function back() {
    if (done) return;
    if (known && Date.now() >= endAt()) hide();
    check();
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') back(); });
  window.addEventListener('focus', function () { if (Date.now() - asked > 5000) back(); });
  window.addEventListener('online', back);
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    if (done) { location.reload(); return; }                    // emptied before: get it from the server again
    if (!OPEN) { hide(); known = null; check(); }
  });

  // Sign out was pressed here: the other tabs show nothing from now on, and leave once the server agrees.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && a.origin === location.origin && a.pathname === '/auth/logout' && !e.defaultPrevented) { forget(); tell({ leaving: true }); }
  }, true);
  if (channel) channel.onmessage = function (e) {
    var m = e.data || {};
    if (done) return;
    if (m.state) { if (m.at > asked) asked = m.at; take(m.state, m.at); }
    else if (m.over) check();
    else if (m.who && known && known.who !== m.who) location.reload();
    else if (m.leaving && known) {
      hide();
      waitingOut = true;
      check();
      setTimeout(function () { waitingOut = false; if (!done) { show(); check(); } }, 10000);
    }
  };

  window.ophqSession = { check: check, over: check, ask: ask };
  check();
})();
