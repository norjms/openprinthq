// How a person sorts a table: kept with their other choices in the hub, so it is the same on every computer they use, and
// in this browser for a farm without a hub.
// SPDX-License-Identifier: AGPL-3.0-or-later
const KEY = (table) => 'ophq-order-' + table;
const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

/** The saved order, or null when there is none. The caller checks it (queueTable.js, readOrder). */
export async function savedOrder(table, fromHub, fetchFn = fetch) {
  if (fromHub) {
    try {
      const r = await fetchFn('/api/me', { credentials: 'include', headers: { accept: 'application/json' } });
      const order = r.ok ? (await r.json())?.prefs?.tables?.[table] : null;
      if (order) return order;
    } catch { /* the hub doesn't answer: what this browser kept */ }
  }
  try { return JSON.parse(localStorage.getItem(KEY(table))); } catch { return null; }
}

export async function saveOrder(table, order, fromHub, fetchFn = fetch) {
  try { order.length ? localStorage.setItem(KEY(table), JSON.stringify(order)) : localStorage.removeItem(KEY(table)); } catch { /* private window */ }
  if (!fromHub) return;
  try { await fetchFn('/api/me/prefs', { method: 'PUT', credentials: 'include', headers: JSON_HEADERS, body: JSON.stringify({ tables: { [table]: order } }) }); }
  catch { /* this browser has it */ }
}
