// Under a hub, one Settings page: the hub's. Bookmarks and links to this one lead to the right part of it.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { redirect } from '@sveltejs/kit';
import { base } from '#lib/base.js';
import { hubSettings, underHub } from '#lib/settingsHome.js';

export function load({ url }) {
  if (underHub(base)) redirect(307, hubSettings(url.searchParams.get('tab')));
}
