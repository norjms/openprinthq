// What the Settings page's cards share: the hub's settings, the print farm rules the hub keeps, and what this person may
// change. The servers decide on every save; this only leaves out what they would refuse.
import { api } from '#lib/api.js';
import { attempt } from '#lib/toast.svelte.js';
import { nav } from '#lib/nav.svelte.js';

/** s: GET /api/settings. rules: GET /api/farm/settings. */
export const kept = $state({ s: null, rules: null });

export async function loadSettings() { kept.s = await api.get('/api/settings'); return kept.s; }
export async function loadRules() { kept.rules = await api.get('/api/farm/settings'); return kept.rules; }
// Only what changed is sent, so a page that has been open for a day doesn't put back what someone else changed since.
export async function put(patch, said = 'Saved') { kept.s = await attempt(() => api.put('/api/settings', patch), said); return kept.s; }
export async function putRules(patch, said = 'Saved') { kept.rules = await attempt(() => api.put('/api/farm/settings', patch), said); return kept.rules; }

/** change: may change what the whole installation has (crafts, updates, the desktops). installer: the OpenPrintHQ installer
 *  looks after this hub, and they may open its pages. farm: { control, owner } on the farm at /apps/farm, or null without
 *  one or without an account there. away: why the farm did not answer. elsewhere: a farm at another address, which keeps
 *  its settings on its own page. */
export const access = $state({ ready: false, change: false, installer: false, farm: null, away: '', elsewhere: null });

const at = (url) => { try { return new URL(url, location.origin).pathname.replace(/\/$/, ''); } catch { return ''; } };

async function loadFarm() {
  access.away = ''; access.elsewhere = null;
  const app = nav.farm?.app;
  if (!app) { access.farm = null; return; }
  if (at(app) !== '/apps/farm') { access.farm = null; access.elsewhere = app; return; }
  try {
    const [{ api: farm }, { allowed }] = await Promise.all([import('farm-web/api.js'), import('farm-web/rights.js')]);
    const me = await farm.me();
    access.farm = me?.hasAccount ? allowed(me) : null;
  } catch (e) { access.farm = null; access.away = e.message || 'It did not answer.'; }
}

export async function loadAccess() {
  await Promise.all([
    api.get('/api/crafts/v1').then((c) => (access.change = !!c.can_change)).catch(() => (access.change = false)),
    api.get('/api/updates/v1').then((u) => (access.installer = !!(u.installer && u.opens_installer))).catch(() => (access.installer = false)),
    loadFarm()
  ]);
  access.ready = true;
}
export const againFarm = loadFarm;
