// Asks the hub, which answers on the same address with the same sign-in. What it says is wrong is the error's message.
// SPDX-License-Identifier: AGPL-3.0-or-later
export async function askHub(method, url, body, otherwise = "The hub didn't take that. Try again.") {
  const r = await fetch(url, { method, credentials: 'include', redirect: 'manual',
    headers: { accept: 'application/json', ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : otherwise);
  return d;
}
