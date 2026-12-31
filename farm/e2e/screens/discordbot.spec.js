// Farm settings, Discord: the bot is set up, a token is never shown, and a person gets a code. Every answer is a stand-in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_PATH || '';
const PORT = Number(process.env.SCREENS_PORT || 4173);
const SHOTS = process.env.SHOTS_DIR || '';

// Under /apps/farm these cards are on the hub's Settings page (frontend/tests/settings.spec.js): run this with a build at the site root.
test.skip(BASE.startsWith('/apps/'), "the hub's Settings has these cards");
const CHANNEL = '123456789012345678';

test('the Discord bot is set up and someone is linked', async ({ page }) => {
  const asked = [], E = '**/engine/api/v1/chat-agent';
  let config = { enabled: false, discord_enabled: false, allow_dms: false, discord_allowed_channels: [], discord_allowed_guilds: [], discord_bot_token_set: false, discord_bot_token_from_env: false, status: { discord: { running: false, error: null } } };
  await page.route(`${E}/config`, (r) => {
    if (r.request().method() === 'PUT') {
      const { discord_bot_token: token, ...rest } = r.request().postDataJSON();
      asked.push(r.request().postDataJSON());
      config = { ...config, ...rest, discord_bot_token_set: config.discord_bot_token_set || !!token, status: { discord: { running: true, error: null } } };
    }
    return r.fulfill({ json: config });
  });
  await page.route(`${E}/links**`, (r) => r.fulfill({ json: [{ id: 3, platform: 'discord', display_name: 'ann', username: 'chat-look', access: 'look' }, { id: 4, platform: 'slack', display_name: 'bob', username: 'chat-look', access: 'look' }] }));
  await page.route(`${E}/link-codes`, (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ json: { code: 'ABCD-EFGH', user_id: 1, username: 'chat-control', expires_at: '2026-12-29T12:00:00' } }); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://127.0.0.1:${PORT + 1}${BASE}/app/settings?tab=alerts`);
  const bot = page.getByRole('region', { name: 'Discord bot' }), people = page.getByRole('region', { name: 'Who may ask it' });
  await expect(bot.getByRole('status')).toHaveText('Off');
  await bot.getByLabel('The bot answers on Discord').check();
  await bot.getByLabel('Bot token').fill('typed-token');
  await bot.getByLabel('Channels it answers in').fill('#prints');
  await expect(bot.getByRole('button', { name: 'Save' })).toBeDisabled();
  await bot.getByLabel('Channels it answers in').fill(CHANNEL);
  await bot.getByRole('button', { name: 'Save' }).click();
  await expect(bot.getByRole('status')).toHaveText('On');
  await expect(bot.getByLabel('Bot token')).toHaveValue('');
  expect(asked[0]).toEqual({ enabled: true, discord_enabled: true, discord_allowed_channels: [CHANNEL], discord_allowed_guilds: [], allow_dms: false, discord_bot_token: 'typed-token' });
  await expect(people.getByText('ann', { exact: true })).toBeVisible();
  await expect(people.getByText('bob', { exact: true })).toHaveCount(0);
  await people.getByLabel('This person may').selectOption('control');
  await people.getByRole('button', { name: 'Make a code' }).click();
  await expect(people.getByText('link ABCD-EFGH')).toBeVisible();
  expect(asked[1]).toEqual({ access: 'control' });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/discord-bot.png`, fullPage: true });
});
