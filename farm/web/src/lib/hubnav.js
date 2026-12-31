// The sidebar is the hub's: the farm draws the hub's navigation list, read from
// the hub (GET /api/nav/v1, see docs/nav-api.md in the hub's repository) when it answers,
// and from the copy built in here (hub-nav.json) when it does not.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An item with `farm_path` is a farm page: it links inside the farm, under the
// base path (/apps/farm). Every other item is a hub page: its `href` is a path
// at the hub's root (or a full address), so it is opened with a full page load.
import { base } from '#lib/base.js';
import FALLBACK from './hub-nav.json';

// The farm's own pages. The hub's list names most of them in its Farm group
// (Projects to Timelapses); these give every farm page
// a breadcrumb and a place in the jump-to palette whether or not the list does.
export const FARM_PAGES = [
  { path: '/app', label: 'Farm', icon: 'grid', exact: true },
  { path: '/app/files', label: 'Files', icon: 'cube', tab: 'Loose files' },
  { path: '/app/slicer', label: 'Slicer', icon: 'layers', tab: 'Slicer settings' },
  { path: '/app/projects', label: 'Projects', icon: 'box' },
  { path: '/app/statistics', label: 'Statistics', icon: 'chart' },
  { path: '/app/reports', label: 'Print reports', icon: 'file-text' },
  // With a hub, the farm's settings are in the hub's Settings, and these two addresses lead there (settingsHome.js).
  { path: '/app/settings', label: 'Farm settings', icon: 'cog', alone: true },
  { path: '/app/instances', label: 'Farm settings', icon: 'cog', hidden: true }
];
export const GENFILAMENT_PAGE = { path: '/app/genfilament', label: 'GenFilament', icon: 'puzzle' };

const isUrl = (h) => /^https?:\/\//i.test(h || '');

/** The fallback list, as the hub would answer it to someone it cannot see. Items marked alone are pages that are a
 *  tab of a hub page (farm_match in the hub's list): a farm without a hub keeps them in the sidebar. */
export function fallbackNav() {
  return { ...FALLBACK, installation: null, farm: null, fromHub: false };
}

// The hub's last answer in this tab, so a page doesn't start with the built-in list and then change.
const KEPT = 'ophq-hub-nav';
function keep(d) {
  try { d ? sessionStorage.setItem(KEPT, JSON.stringify(d)) : sessionStorage.removeItem(KEPT); } catch { /* private window */ }
}

/** What to draw until loadHubNav answers: the hub's last answer, or the built-in list without the "alone" pages.
 *  The very first draw asks for the built-in list (kept = false), because the server drew the page with that one. */
export function firstNav(kept = true) {
  if (kept) try {
    const d = JSON.parse(sessionStorage.getItem(KEPT));
    if (validNav(d)) return { ...d, fromHub: true };
  } catch { /* none, or a private window */ }
  const d = fallbackNav();
  return { ...d, groups: d.groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.alone) })) };
}

/** The hub page this farm page is a tab of (Models for the files, Slicing for the slicer), or null. */
export function hubPageOf(doc, path) {
  if (!doc?.fromHub) return null;
  return doc.groups.flatMap((g) => g.items).find((i) => (i.farm_match || []).includes(path)) || null;
}

/** Whether an answer looks like the hub's sidebar (version 1). */
export function validNav(d) {
  return !!d && d.version === 1 && Array.isArray(d.groups) && d.groups.length > 0 &&
    d.groups.every((g) => g && typeof g.label === 'string' && Array.isArray(g.items));
}

/** Read the hub's sidebar. Falls back to the built-in copy on any failure. */
export async function loadHubNav(fetchFn = fetch) {
  try {
    const r = await fetchFn('/api/nav/v1', { credentials: 'include', headers: { accept: 'application/json' } });
    const d = r.ok ? await r.json() : null;
    if (!validNav(d)) { keep(null); return fallbackNav(); }
    keep(d);
    return { ...d, fromHub: true };
  } catch {
    keep(null);
    return fallbackNav();
  }
}

/**
 * Sidebar groups for the farm: each item gets `href` (where it goes from here),
 * `farm` (a page of this farm, routed in the app) and `reload` (a hub page).
 * The list is the hub's as it is, the Farm group included (pages only the farm
 * has, after Print); items needing a permission the hub did not grant are
 * already left out by it, and so is a group left empty.
 */
export function farmGroups(doc) {
  return (doc?.groups || []).map((g) => ({
    label: g.label,
    items: (g.items || []).filter((i) => i && i.label && (i.href || i.farm_path)).map((i) => {
      if (i.farm_path) return { ...i, href: base + i.farm_path, path: i.farm_path, farm: true, reload: false };
      return { ...i, href: i.href, farm: false, reload: true, external: false, abs: isUrl(i.href) };
    })
  })).filter((g) => g.items.length);
}

/** The page a farm path (without the base) belongs to: a farm item of the sidebar, a hub item that has it as a tab, or
 *  one of FARM_PAGES. */
export function farmCurrent(groups, path, extra = []) {
  let best = null;
  for (const g of groups) {
    for (const i of g.items) {
      if (!i.farm) continue;
      if (path === i.path || path.startsWith(i.path + '/')) {
        if (!best || i.path.length > best.item.path.length) best = { group: g.label, item: i };
      }
    }
  }
  if (best) return best;
  const under = (p) => path === p || path.startsWith(p + '/');
  for (const g of groups) for (const i of g.items) if ((i.farm_match || []).some(under)) return { group: g.label, item: { ...i, path: i.farm_match.find(under) } };
  let page = null;
  for (const p of [...FARM_PAGES, ...extra]) {
    const hit = p.exact ? path === p.path : path === p.path || path.startsWith(p.path + '/');
    if (hit && (!page || p.path.length > page.path.length)) page = p;
  }
  return page ? { group: null, item: { ...page, href: base + page.path, farm: true } } : null;
}
