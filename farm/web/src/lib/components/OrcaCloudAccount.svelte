<script>
  // OpenPrintHQ Farm, the engine's Orca Cloud sign-in.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  // OrcaSlicer (2.4 and later) keeps a person's own printers, processes and filaments in their Orca Cloud account.
  // Signing the engine in to the same account the OrcaSlicer desktop uses gives the Slice dialog the same lists.
  // Orca Cloud pairs an app by a short code the person approves on orcaslicer.com (OAuth device sign-in): the farm
  // never sees the account's password, and the pairing can be removed here or in Orca Cloud.
  import { onMount, onDestroy } from 'svelte';
  import { api } from '#lib/api.js';

  let status = $state(null);
  let loaded = $state(false);
  let pairing = $state(null);     // { user_code, verification_uri, verification_uri_complete, interval, expires_in }
  let busy = $state(false);
  let msg = $state(null);
  let timer = null;

  async function refresh() {
    status = await api.orcaCloudStatus().catch(() => null);
    loaded = true;
  }
  onMount(refresh);
  onDestroy(() => clearTimeout(timer));

  async function start() {
    busy = true; msg = null;
    try {
      pairing = await api.orcaCloudStart();
      poll();
    } catch (e) {
      msg = { kind: 'err', text: e.message || 'Orca Cloud did not start the sign-in.' };
    } finally { busy = false; }
  }

  function poll() {
    clearTimeout(timer);
    if (!pairing) return;
    timer = setTimeout(async () => {
      try {
        const r = await api.orcaCloudPoll();
        if (r?.connected || r?.status === 'complete') {
          pairing = null;
          msg = { kind: 'ok', text: 'Signed in. The Slice dialog now lists your Orca Cloud printers and presets.' };
          await refresh();
          return;
        }
        if (r?.status === 'access_denied') { pairing = null; msg = { kind: 'err', text: 'The sign-in was declined in Orca Cloud.' }; return; }
        if (r?.status === 'expired_token' || r?.status === 'expired') { pairing = null; msg = { kind: 'err', text: 'The code expired. Start again.' }; return; }
        if (r?.status === 'slow_down') pairing = { ...pairing, interval: (pairing.interval || 5) + 5 };
        poll();
      } catch (e) {
        pairing = null;
        msg = { kind: 'err', text: e.message || 'Could not check the sign-in.' };
      }
    }, Math.max(3, Number(pairing.interval) || 5) * 1000);
  }

  function cancel() { clearTimeout(timer); pairing = null; msg = null; }

  async function logout() {
    busy = true; msg = null;
    try { await api.orcaCloudLogout(); msg = { kind: 'ok', text: 'Signed out of Orca Cloud.' }; await refresh(); }
    catch (e) { msg = { kind: 'err', text: e.message || 'Sign-out failed.' }; }
    finally { busy = false; }
  }
</script>

{#if loaded && status}
  <div class="ah-glass ah-card orca" id="orca-cloud">
    <div class="oh">
      <h2 class="ah-card-title">Orca Cloud account</h2>
      <span class="chip {status.connected ? 'ok' : 'accent'}">{status.connected ? 'Connected' : 'Not connected'}</span>
    </div>
    <p class="ah-muted">
      Sign the farm in to the Orca Cloud account your OrcaSlicer desktop uses, so the Slice dialog offers the same
      printers, processes and filaments you saved in OrcaSlicer.
    </p>
    {#if status.connected}
      <div class="kv mono">
        <div><span>account</span>{status.email || status.user_id || ''}</div>
      </div>
      <div class="flex gap acts">
        <button class="btn btn-ghost btn-sm" onclick={logout} disabled={busy}>{busy ? 'Signing out' : 'Sign out'}</button>
      </div>
    {:else if pairing}
      <div class="pair">
        <span class="evh">Approve this code in Orca Cloud</span>
        <div class="code mono">{pairing.user_code}</div>
        <p class="ah-muted">
          Open <a href={pairing.verification_uri_complete || pairing.verification_uri} target="_blank" rel="noopener noreferrer">Orca Cloud's approval page</a>,
          signed in to the account your OrcaSlicer desktop uses, and approve the code. This page notices on its own.
        </p>
        <button class="btn btn-ghost btn-sm" onclick={cancel}>Cancel</button>
      </div>
    {:else}
      <div class="flex gap acts">
        <button class="btn btn-primary btn-sm" onclick={start} disabled={busy}>{busy ? 'Starting' : 'Connect Orca Cloud'}</button>
      </div>
    {/if}
    {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
  </div>
{/if}

<style>
  .oh { display: flex; align-items: center; justify-content: space-between; }
  .evh { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin: 5.5px 0 5.5px; }
  .code { font-size: calc(22.5px * var(--ophq-text-scale, 1)); letter-spacing: 0.18em; font-weight: 600; margin: 3px 0 8.5px; }
  .tiny { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .acts { margin-top: 5.5px; }
  .ok-msg { color: var(--ophq-success); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
</style>
