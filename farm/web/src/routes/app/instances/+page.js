// This page moved into the settings long ago; old links still work.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { redirect } from '@sveltejs/kit';
import { base } from '#lib/base.js';
import { hubSettings, underHub } from '#lib/settingsHome.js';

export function load() {
  redirect(307, underHub(base) ? hubSettings('admin') : base + '/app/settings?tab=farm');
}
