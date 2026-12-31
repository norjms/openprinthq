// Under a hub the farm's settings are part of the hub's one Settings page. This says where the farm's own settings
// address, and each of its old tabs, leads there. A #section at the end of the address goes along by itself.
// SPDX-License-Identifier: AGPL-3.0-or-later
const TABS = {
  printers: 'printing', names: 'printing', sensors: 'sensors', system: 'installation', admin: 'installation',
  look: 'you', discord: 'alerts'
};

/** The hub's address for the farm's settings, for an old tab (?tab=) or none. */
export const hubSettings = (tab) => `/settings?tab=${TABS[tab] || 'printing'}`;

// The same place on the page of a farm on its own (routes/app/settings), where it has another name.
const ALONE = { installation: 'farm', you: 'look' };

/** The address of one group of settings, and of one card in it, from this farm's pages. */
export function settingsLink(base, group, card = '') {
  const to = underHub(base) ? `/settings?tab=${group}` : `${base}/app/settings?tab=${ALONE[group] || group}`;
  return card ? `${to}#${card}` : to;
}

/** Is this farm served inside a hub (at /apps/farm), which then has the settings? */
export const underHub = (base) => base.startsWith('/apps/');
