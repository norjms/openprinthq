<script>
  // Settings, This installation: Cloudflare's relay (TURN) for cameras watched from outside. The token is only sent, never
  // read back, so the boxes start empty and empty means unchanged. Owners only.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let turn = $state({ configured: false, key_id_hint: null });
  let keyId = $state('');
  let token = $state('');
  let busy = $state(false);
  let msg = $state(null);
  onMount(() => { api.adminSettings().then((r) => { turn = r.cf_turn || turn; }).catch((e) => (msg = { kind: 'err', text: e.message || 'This setting could not be read.' })); });

  async function run(fn, wrong) {
    busy = true; msg = null;
    try { msg = { kind: 'ok', text: await fn() }; } catch (e) { msg = { kind: 'err', text: e.message || wrong }; } finally { busy = false; }
  }
  const save = () => run(async () => {
    const r = await api.saveAdminSettings({ ...(keyId.trim() ? { cf_turn_key_id: keyId.trim() } : {}), ...(token.trim() ? { cf_turn_api_token: token.trim() } : {}) });
    turn = r.cf_turn || turn; keyId = ''; token = '';
    return 'Saved. The token is kept encrypted and is never shown again.';
  }, 'The relay was not saved.');
  const clear = () => run(async () => {
    const r = await api.saveAdminSettings({ cf_turn_key_id: '', cf_turn_api_token: '' });
    turn = r.cf_turn || { configured: false, key_id_hint: null };
    return 'Removed. Cameras go straight to the viewer again.';
  }, 'The relay was not removed.');
  const test = () => run(async () => { const r = await api.testTurn(); return `It works: Cloudflare gave ${r.relay_urls} relay address${r.relay_urls === 1 ? '' : 'es'}.`; }, 'The relay did not answer.');
</script>

<section class="ah-glass ah-card" data-testid="camera-relay">
  <div class="head"><h2 class="ah-card-title">Cameras from outside</h2>
    <span class="chip {turn.configured ? 'ok' : ''}">{turn.configured ? `Relay set up (key ${turn.key_id_hint})` : 'No relay'}</span></div>
  <p class="ah-muted">Camera video goes straight to the person watching when their network allows it. Some networks, such as a phone away from home, don't. Then the video needs a relay (TURN). Make a TURN key in your Cloudflare account under Realtime and put it here. Without one, cameras work at home and on open networks.</p>
  <form onsubmit={(e) => { e.preventDefault(); save(); }}>
    <div class="ah-field"><label for="turn-id">TURN key ID</label><input id="turn-id" class="input" type="text" bind:value={keyId} placeholder={turn.configured ? 'Unchanged' : ''} autocomplete="off" /></div>
    <div class="ah-field"><label for="turn-token">API token</label><input id="turn-token" class="input" type="password" bind:value={token} placeholder={turn.configured ? 'Unchanged' : ''} autocomplete="off" /></div>
    <div class="row">
      <button class="btn btn-sm" disabled={busy || (!keyId.trim() && !token.trim())}>Save</button>
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy || !turn.configured} onclick={test}>Test</button>
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy || !turn.configured} onclick={clear}>Remove</button>
    </div>
  </form>
  {#if msg}<p class={msg.kind} role="status">{msg.text}</p>{/if}
</section>

<style>
  .head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  form { display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
