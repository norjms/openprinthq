export class ApiError extends Error {
  // again: the hub wants the password typed again first, and the question is on the screen already.
  constructor(status, message, again = false) { super(message); this.status = status; this.again = again; }
}

// Adding a phone, making a key or changing someone's role needs the password typed in the last minutes, and the guard
// asks for it. This is where to come back to, when that is more than this page: Devices brings its choices along.
let comeBack = null;
export function comeBackTo(url) { comeBack = url; }

// The sign-in is over: the guard empties the page and goes to sign in (static/session-guard.js).
function signedOut() {
  if (globalThis.ophqSession) globalThis.ophqSession.over();
  else location.href = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

async function req(method, url, body, isForm = false) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(url, opts);
  if (r.status === 401) { signedOut(); throw new ApiError(401, 'sign in'); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = (data && data.detail) ? (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)) : `${r.status} ${r.statusText}`;
    const again = r.status === 403 && r.headers.get('Sign-In-Again') === '1';
    if (again) globalThis.ophqSession?.ask(msg, comeBack);
    throw new ApiError(r.status, msg, again);
  }
  return data;
}

export const api = {
  get: (u) => req('GET', u),
  post: (u, b) => req('POST', u, b ?? {}),
  put: (u, b) => req('PUT', u, b),
  patch: (u, b) => req('PATCH', u, b),
  del: (u) => req('DELETE', u),
  form: (u, fd) => req('POST', u, fd, true),
  upload: (u, files, extra = {}) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return req('POST', u, fd, true);
  }
};

export const fmtTime = (s) => {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};
// The currency the shop sells in, known once somebody is signed in (session.svelte.js).
let shopCurrency = 'USD';
export function setCurrency(code) { if (/^[A-Z]{3}$/.test(code || '')) shopCurrency = code; }
export const fmtMoney = (v, currency = null) => (v == null || v === '' ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: /^[A-Z]{3}$/.test(currency || '') ? currency : shopCurrency }).format(Number(v)));
export const fmtBytes = (b) => {
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`;
};
// A moment as date and time in the viewer's locale ("11/30/2026, 1:35 PM"), for labels that must not go stale.
export const fmtWhen = (iso) => {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleString([], { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
export const ago = (iso) => {
  if (!iso) return '';
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};

// A day picked in a date box is 5 PM of that day where the person is, and is shown as the same day again.
export const dueAt = (day) => (day ? new Date(`${day}T17:00`).toISOString() : null);
export const dayOf = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
