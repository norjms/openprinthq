<script>
  // OpenPrintHQ Farm, Bambu account sign-in.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  // The engine keeps one Bambu account sign-in. It is used for cloud slicing
  // presets and by Add printer, which reads a Bambu printer's access code from
  // the account when the code box is left empty. Email and password go straight
  // to the engine's /cloud/login; the farm stores neither.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let status = $state(null);
  let loaded = $state(false);
  let devices = $state(null);
  let devicesErr = $state(null);

  let email = $state('');
  let password = $state('');
  let region = $state('global');
  let code = $state('');
  let step = $state('login');   // 'login' | 'verify'
  let verifyType = $state(null);
  let tfaKey = $state(null);
  let busy = $state(false);
  let msg = $state(null);

  const connected = $derived(!!status?.is_authenticated && !status?.sign_in_expired);

  async function refresh() {
    status = await api.cloudStatus().catch(() => null);
    loaded = true;
    devices = null; devicesErr = null;
    if (status?.is_authenticated && !status?.sign_in_expired) {
      try { devices = await api.cloudDevices(); }
      catch (e) { devicesErr = e.message || 'could not list the printers on the account'; }
    }
  }
  onMount(refresh);

  function done(r) {
    password = ''; code = ''; tfaKey = null; verifyType = null; step = 'login';
    msg = { kind: 'ok', text: r?.message || 'Signed in.' };
    return refresh();
  }

  async function login(e) {
    e.preventDefault();
    busy = true; msg = null;
    try {
      const r = await api.cloudLogin({ email: email.trim(), password, region });
      if (r?.success) await done(r);
      else if (r?.needs_verification) {
        step = 'verify'; verifyType = r.verification_type || 'email'; tfaKey = r.tfa_key || null;
        password = '';
        msg = { kind: 'ok', text: verifyType === 'totp'
          ? 'Enter the 6-digit code from your authenticator app.'
          : 'Bambu emailed you a code. Enter it below.' };
      } else {
        msg = { kind: 'err', text: r?.reason === 'captcha'
          ? 'Bambu is asking this network for a captcha, so no sign-in works for now. Try again later.'
          : (r?.message || 'Sign-in failed.') };
      }
    } catch (e2) { msg = { kind: 'err', text: e2.message || 'Sign-in failed.' }; }
    finally { busy = false; }
  }

  async function verify(e) {
    e.preventDefault();
    busy = true; msg = null;
    try {
      const r = await api.cloudVerify({ email: email.trim(), code: code.trim(), tfa_key: tfaKey, region });
      if (r?.success) await done(r);
      else msg = { kind: 'err', text: r?.message || 'That code was not accepted.' };
    } catch (e2) { msg = { kind: 'err', text: e2.message || 'That code was not accepted.' }; }
    finally { busy = false; }
  }

  async function logout() {
    busy = true; msg = null;
    try { await api.cloudLogout(); msg = { kind: 'ok', text: 'Signed out.' }; await refresh(); }
    catch (e) { msg = { kind: 'err', text: e.message || 'Sign-out failed.' }; }
    finally { busy = false; }
  }

  function back() { step = 'login'; code = ''; tfaKey = null; msg = null; }
</script>

{#if loaded && status}
  <div class="ah-glass ah-card bambu" id="bambu">
    <div class="bh">
      <h2 class="ah-card-title">Bambu account</h2>
      <span class="chip {connected ? 'ok' : 'accent'}">{connected ? 'Connected' : status.sign_in_expired ? 'Sign-in expired' : 'Not connected'}</span>
    </div>
    <p class="ah-muted">Sign in to your Bambu Lab account so Add printer can take a Bambu printer's access code from the account (leave the code empty), and so the slicer can use your cloud presets.</p>

    {#if connected}
      <div class="kv mono">
        <div><span>account</span>{status.email ?? ''}</div>
        <div><span>region</span>{status.region ?? ''}</div>
      </div>
      {#if devices}
        <span class="evh">Printers on this account</span>
        {#if devices.length === 0}
          <p class="ah-muted">No printers are bound to this account.</p>
        {:else}
          <div class="devs">
            {#each devices as d (d.dev_id)}
              <div class="dev"><span>{d.name}</span><span class="muted mono tiny">{d.dev_product_name || d.dev_model_name || ''} · {d.dev_id}{d.online ? '' : ' · offline'}</span></div>
            {/each}
          </div>
        {/if}
      {:else if devicesErr}
        <p class="err">{devicesErr}</p>
      {/if}
      <div class="flex gap acts">
        <button class="btn btn-ghost btn-sm" onclick={logout} disabled={busy}>{busy ? 'Signing out' : 'Sign out'}</button>
      </div>
    {:else if step === 'login'}
      {#if status.sign_in_expired}<p class="err">Bambu no longer accepts the saved sign-in. Sign in again.</p>{/if}
      <form class="grid2" onsubmit={login}>
        <div class="fld"><label for="bemail">Email</label><input id="bemail" class="input" type="email" autocomplete="username" required bind:value={email} /></div>
        <div class="fld"><label for="bpass">Password</label><input id="bpass" class="input" type="password" autocomplete="current-password" required bind:value={password} /></div>
        <div class="fld"><label for="bregion">Region</label>
          <select id="bregion" class="input" bind:value={region}><option value="global">Global</option><option value="china">China</option></select>
        </div>
        <div class="fld end"><button class="btn btn-primary btn-sm" disabled={busy || !email || !password}>{busy ? 'Signing in' : 'Sign in'}</button></div>
      </form>
    {:else}
      <form class="grid2" onsubmit={verify}>
        <div class="fld"><label for="bcode">{verifyType === 'totp' ? 'Authenticator code' : 'Code from the email'}</label>
          <input id="bcode" class="input mono" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required bind:value={code} /></div>
        <div class="fld end flex gap">
          <button class="btn btn-primary btn-sm" disabled={busy || !code}>{busy ? 'Checking' : 'Verify'}</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick={back} disabled={busy}>Back</button>
        </div>
      </form>
    {/if}
    {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
  </div>
{/if}

<style>
  .bh { display: flex; align-items: center; justify-content: space-between; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; }
  .fld { display: flex; flex-direction: column; gap: 4px; }
  .fld label { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .fld.end { justify-content: flex-end; flex-direction: row; align-items: flex-end; }
  .evh { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin: 12.5px 0 5.5px; }
  .devs { display: flex; flex-direction: column; gap: 5px; }
  .dev { display: flex; flex-direction: column; gap: 1.5px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .tiny { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .acts { margin-top: 14px; }
  .ok-msg { color: var(--ophq-success); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  @media (max-width: 700px) { .grid2 { grid-template-columns: 1fr; } }
</style>
