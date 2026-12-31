// The farm's old settings addresses lead to the hub's one Settings page, and stay the farm's own without a hub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hubSettings, settingsLink, underHub } from '../src/lib/settingsHome.js';
import { readFileSync } from 'node:fs';

const GROUPS = [...readFileSync(new URL('../../../frontend/src/lib/settings/sections.js', import.meta.url), 'utf8').matchAll(/^ {2}\{ id: '(\w+)', name:/gm)].map((m) => m[1]);

test('every old tab leads to a group the hub has', () => {
  assert.equal(GROUPS.length, 11);
  for (const t of [null, 'general', 'printers', 'names', 'sensors', 'system', 'discord', 'look', 'admin', 'anything']) {
    const u = new URL(hubSettings(t), 'http://x');
    assert.equal(u.pathname, '/settings');
    assert.ok(GROUPS.includes(u.searchParams.get('tab')), t);
  }
  assert.equal(hubSettings('sensors'), '/settings?tab=sensors');
  assert.equal(hubSettings('discord'), '/settings?tab=alerts');
});

test('a link to one card, with a hub and without', () => {
  assert.equal(underHub('/apps/farm'), true);
  assert.equal(underHub(''), false);
  assert.equal(settingsLink('/apps/farm', 'accounts', 'bambu'), '/settings?tab=accounts#bambu');
  assert.equal(settingsLink('', 'accounts', 'bambu'), '/app/settings?tab=accounts#bambu');
  assert.equal(settingsLink('', 'installation'), '/app/settings?tab=farm');
});
