<script>
  // Farm settings, Discord: the bot that answers on Discord, how to make one, and who it listens to. Owners only.
  // A saved token is never shown.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { body, ids, state as botState } from '#lib/discordBot.js';

  let c = $state(null), f = $state(null), links = $state([]), access = $state('look'), code = $state(null);
  let busy = $state(false), err = $state(''), saved = $state(false), sure = $state(0);
  const now = $derived(c ? botState(c) : null);
  const wrongIds = $derived(!!f && ((!!f.channels.trim() && !ids(f.channels).length) || (!!f.servers.trim() && !ids(f.servers).length)));

  async function attempt(fn) {
    busy = true; err = ''; saved = false;
    try { await fn(); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = false; }
  }
  function show(config) {
    c = config;
    f = { on: c.enabled && c.discord_enabled, token: '', channels: c.discord_allowed_channels.join('\n'), servers: c.discord_allowed_guilds.join('\n'), dms: c.allow_dms };
  }
  onMount(() => attempt(async () => { show(await api.chatBot()); links = (await api.chatLinks()).filter((l) => l.platform === 'discord'); }));
  const save = () => attempt(async () => {
    show(await api.saveChatBot(body(f))); saved = true;
    // Discord answers a moment after the bot has started: a wrong token shows only then.
    if (c.enabled) setTimeout(async () => { try { c = await api.chatBot(); } catch { /* the next look says it */ } }, 4000);
  });
  const make = () => attempt(async () => { code = await api.chatLinkCode(access); });
  const remove = (l) => (sure === l.id ? attempt(async () => { sure = 0; await api.removeChatLink(l.id); links = links.filter((x) => x.id !== l.id); }) : (sure = l.id));
</script>

<div class="cols">
  <section class="ah-glass ah-card" aria-label="Discord bot">
    <h2 class="ah-card-title">Discord bot</h2>
    <p class="ah-muted">Ask it on Discord what prints, what waits and what failed, or for a picture from a printer's camera. People you let control can also pause, resume, cancel and queue.</p>
    {#if f}
      <p class="state" class:bad={now.bad} role="status">{now.text}</p>
      <form onsubmit={(e) => { e.preventDefault(); save(); }}>
        <label class="check"><input type="checkbox" bind:checked={f.on} /> The bot answers on Discord</label>
        <label>Bot token<input class="input" type="password" autocomplete="off" bind:value={f.token} disabled={c.discord_bot_token_from_env} placeholder={c.discord_bot_token_from_env ? 'Set on the machine' : c.discord_bot_token_set ? 'One is saved. Type a new one to replace it' : 'From the bot\'s page on Discord'} /></label>
        <label>Channels it answers in<textarea class="input" rows="2" bind:value={f.channels} placeholder="Channel IDs, one per line"></textarea></label>
        <label>Only on these servers<textarea class="input" rows="1" bind:value={f.servers} placeholder="Server IDs. Empty for every server it is on"></textarea></label>
        <label class="check"><input type="checkbox" bind:checked={f.dms} /> Answer direct messages too</label>
        {#if wrongIds}<p class="err">An ID is a number of 17 to 20 digits, not a name. Step 4 says how to copy it.</p>{/if}
        <button class="btn btn-primary btn-sm" disabled={busy || wrongIds}>{busy ? 'One moment' : 'Save'}</button>
        {#if saved}<span class="muted">Saved.</span>{/if}
      </form>
    {/if}
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </section>

  <section class="ah-glass ah-card" aria-label="How to make the bot">
    <h2 class="ah-card-title">How to make the bot</h2>
    <ol>
      <li>Open <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">Discord's developer page</a>, press New Application and name it. Use a new one, not a bot that already runs somewhere else.</li>
      <li>Under Bot, press Reset Token, copy the token and paste it here. Turn Public Bot off. None of the privileged intents are needed.</li>
      <li>Under OAuth2, URL Generator, choose <b>bot</b>, then the permissions <b>View Channels</b>, <b>Send Messages</b>, <b>Attach Files</b> and <b>Read Message History</b>. Open the address it makes and add the bot to your server.</li>
      <li>In Discord, turn on Developer Mode under User Settings, Advanced. Then right-click a channel, Copy Channel ID, and paste it here.</li>
      <li>Turn the bot on and save. Then link yourself below.</li>
    </ol>
  </section>
</div>

<section class="ah-glass ah-card people" aria-label="Who may ask it">
  <h2 class="ah-card-title">Who may ask it</h2>
  <p class="ah-muted">The bot answers only people with a code from here. Pictures and answers in a channel can be seen by everyone in that channel.</p>
  {#each links as l (l.id)}
    <div class="link"><div><b>{l.display_name || 'A Discord account'}</b> <span class="muted">{l.access === 'control' ? 'may look and control' : l.access === 'look' ? 'may look' : `acts as ${l.username}`}</span></div>
      <button class="btn btn-ghost btn-sm" disabled={busy} aria-label="Remove {l.display_name || 'this account'}" onclick={() => remove(l)}>{sure === l.id ? 'Yes, remove' : 'Remove'}</button></div>
  {/each}
  <div class="row">
    <label>This person may<select class="input" bind:value={access}><option value="look">Look: status, queue, failures and pictures</option><option value="control">Look and control: also pause, resume, cancel and queue</option></select></label>
    <button class="btn btn-ghost btn-sm" disabled={busy} onclick={make}>Make a code</button>
  </div>
  {#if code}<p>They send this to the bot within 10 minutes, in a channel after its name: <code>link {code.code}</code></p>{/if}
</section>

<style>
  p { margin: 0; } form { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr)); gap: 14px; align-items: start; }
  section { display: flex; flex-direction: column; gap: 10px; } .people { margin-top: 14px; }
  label { display: flex; flex-direction: column; gap: 3.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); width: 100%; } .check { flex-direction: row; align-items: center; gap: 7px; }
  .input { width: 100%; } textarea { resize: vertical; font-family: inherit; } .state { font-weight: 600; } .bad, .err { color: var(--ophq-danger); }
  ol { margin: 0; padding-left: 17px; display: flex; flex-direction: column; gap: 7px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .link { display: flex; justify-content: space-between; gap: 10.5px; align-items: center; font-size: calc(12.5px * var(--ophq-text-scale, 1)); } .row { display: flex; gap: 8.5px; align-items: flex-end; flex-wrap: wrap; }
  .row label { flex: 1 1 260px; width: auto; max-width: 460px; } code { font-size: calc(14px * var(--ophq-text-scale, 1)); user-select: all; }
</style>
