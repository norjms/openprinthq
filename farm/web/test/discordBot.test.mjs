import test from 'node:test';
import assert from 'node:assert/strict';
import { body, ids, state } from '../src/lib/discordBot.js';

test("Discord's IDs are found in whatever was pasted", () => {
  assert.deepEqual(ids('123456789012345678, 223456789012345678\n123456789012345678'), ['123456789012345678', '223456789012345678']);
  assert.deepEqual(ids('https://discord.com/channels/123456789012345678/223456789012345678'), ['123456789012345678', '223456789012345678']);
  assert.deepEqual(ids('#prints 42'), []);
});

test('the token goes only when it was typed', () => {
  const f = { on: true, token: ' ', channels: '123456789012345678', servers: '', dms: false };
  assert.deepEqual(body(f), { enabled: true, discord_enabled: true, discord_allowed_channels: ['123456789012345678'], discord_allowed_guilds: [], allow_dms: false });
  assert.equal(body({ ...f, token: ' abc ' }).discord_bot_token, 'abc');
});

test('its state is said in words', () => {
  const c = { enabled: true, discord_enabled: true, discord_bot_token_set: true, discord_allowed_channels: ['1'], allow_dms: false, status: { discord: { running: true, error: null } } };
  assert.deepEqual(state(c), { text: 'On', bad: false });
  assert.equal(state({ ...c, enabled: false }).text, 'Off');
  assert.match(state({ ...c, discord_bot_token_set: false }).text, /bot token/);
  assert.match(state({ ...c, discord_allowed_channels: [] }).text, /channel/);
  assert.match(state({ ...c, status: { discord: { running: false, error: 'LoginFailure' } } }).text, /did not accept/);
  assert.ok(!state({ ...c, status: { discord: { running: false, error: 'GatewayNotFound' } } }).text.includes('GatewayNotFound'));
});
