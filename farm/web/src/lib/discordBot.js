// The Discord bot's settings: what the form sends, and what its state means.
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Discord's IDs in what was typed: 17 to 20 digits each, however they are separated. */
export const ids = (text) => [...new Set(String(text || '').match(/\b\d{17,20}\b/g) || [])];

/** What the engine gets. The token goes only when a new one was typed. */
export const body = (f) => ({
  enabled: !!f.on, discord_enabled: !!f.on, discord_allowed_channels: ids(f.channels), discord_allowed_guilds: ids(f.servers), allow_dms: !!f.dms,
  ...(f.token.trim() ? { discord_bot_token: f.token.trim() } : {})
});

/** The bot's state in words, and whether it needs someone. */
export function state(c) {
  if (!c.enabled || !c.discord_enabled) return { text: 'Off', bad: false };
  if (!c.discord_bot_token_set) return { text: 'Needs its bot token.', bad: true };
  if (!c.discord_allowed_channels.length && !c.allow_dms) return { text: 'Needs a channel to answer in, or direct messages.', bad: true };
  const s = c.status?.discord;
  if (s?.error === 'LoginFailure') return { text: 'Discord did not accept the bot token. Reset it on the bot\'s page there and type the new one here.', bad: true };
  if (s?.error) return { text: 'The connection to Discord failed. Save again to try once more.', bad: true };
  return s?.running ? { text: 'On', bad: false } : { text: 'Not running. Save again to start it.', bad: true };
}
