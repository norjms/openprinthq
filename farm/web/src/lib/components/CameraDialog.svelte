<script>
  // Add a camera to a printer, or change one: its label, and for a camera added by address, the address and the
  // user name and password it asks for. An ONVIF camera is asked for its streams instead, to pick one. Both are typed as they are: the farm does any encoding (camera-address.js).
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { cameraFormError, cameraPatch } from '#lib/cameraChoice.js';

  // camera: null to add one; else the camera from the list.
  let { printerId, printerName = '', camera = null, onclose = () => {}, onsaved = () => {} } = $props();

  const adding = !camera;
  const byAddress = adding || camera.kind === 'extra';
  const saved = !adding && camera.has_login === true;
  let name = $state(camera ? camera.camera_name : '');
  // An added camera's user name and password are never sent back, so each box starts empty and an empty one keeps
  // what the camera has.
  let url = $state('');
  let username = $state('');
  let password = $state('');
  let show = $state(false);
  let forget = $state(false);
  let busy = $state(false);
  let err = $state(null);
  // ONVIF: the camera's own address, and what it offers. Changing what was asked with takes the answer away.
  let onvif = $state(false);
  let address = $state('');
  let looking = $state(false);
  let streams = $state(null);
  const asked = $derived(JSON.stringify([address.trim(), username, password]));
  let answered = $state('');
  const found = $derived(streams && answered === asked ? streams : null);

  async function look() {
    err = null; looking = true; url = '';
    const now = asked;
    try {
      streams = (await api.onvifStreams({ address: address.trim(), username, password })).streams;
      answered = now;
      url = streams[0].url;
    } catch (e) { streams = null; err = e?.message || 'The camera could not be asked. Try again.'; }
    finally { looking = false; }
  }
  function kind(k) { onvif = k; url = ''; streams = null; err = null; }

  const keep = saved ? 'Saved' : '';
  const keepPassword = saved && camera.has_password === false ? 'None saved' : keep;

  async function save(e) {
    e?.preventDefault();
    if (onvif && !found) { if (address.trim()) await look(); return; }
    err = cameraFormError(name, url, { needUrl: adding || (byAddress && url.trim() !== '') });
    if (err) return;
    busy = true;
    try {
      const fields = cameraPatch({ name, url, username, password, forget });
      if (adding) await api.addCamera(printerId, fields);
      else if (camera.kind === 'extra') await api.updateCamera(camera.id, fields);
      else await api.setOwnCamera(printerId, camera.kind, { name: name.trim() });
      onsaved();
    } catch (e2) {
      err = e2?.message || (adding ? 'Could not add the camera.' : 'Could not change the camera.');
      busy = false;
    }
  }
</script>

<ModalShell title={adding ? 'Add a camera' : 'Edit camera'} subtitle={printerName} width="480px" {busy} {onclose}>
  <form class="f" onsubmit={save} id="camera-form" autocomplete="off">
    <label>Label
      <input class="input" bind:value={name} maxlength="60" placeholder="Nozzle cam" autocomplete="off" data-testid="camera-label" />
    </label>
    {#if adding}
      <div class="ah-seg" role="group" aria-label="Kind of camera">
        <button type="button" aria-pressed={!onvif} onclick={() => kind(false)}>Stream address</button>
        <button type="button" aria-pressed={onvif} onclick={() => kind(true)} data-testid="camera-onvif">ONVIF camera</button>
      </div>
    {/if}
    {#if onvif}
      <label>Camera address
        <input class="input mono" bind:value={address} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="300"
               placeholder="192.0.2.60" data-testid="onvif-address" />
      </label>
      <p class="muted tiny">Its address on your network, with the port when it isn't 80, as in <code>192.0.2.60:8000</code>.</p>
    {:else if byAddress}
      <label>Stream address
        <input class="input mono" bind:value={url} autocomplete="off" autocapitalize="off" spellcheck="false" data-testid="camera-url"
               placeholder={adding ? 'rtsp://camera.local:554/stream1' : (camera.source || 'rtsp://camera.local:554/stream1')} />
      </label>
      {#if !adding}
        <p class="muted tiny">Leave the address empty to keep the one it has.</p>
      {/if}
    {/if}
    {#if byAddress}
      <div class="two">
        <label>User name
          <input class="input" bind:value={username} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="256"
                 disabled={forget} placeholder={keep} data-testid="camera-username" />
        </label>
        <label>Password
          <span class="pw">
            <input class="input" type={show ? 'text' : 'password'} value={password} oninput={(e) => (password = e.currentTarget.value)}
                   autocomplete="new-password" autocapitalize="off" spellcheck="false" maxlength="256"
                   disabled={forget} placeholder={keepPassword} data-testid="camera-password" />
            <button class="btn btn-ghost btn-sm" type="button" onclick={() => (show = !show)} disabled={forget}
                    aria-label={show ? 'Hide the password' : 'Show the password'} data-testid="camera-show">{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
      </div>
      {#if saved}
        <label class="check"><input type="checkbox" bind:checked={forget} data-testid="camera-forget" />Remove the saved user name and password</label>
      {/if}
      <p class="muted tiny">{#if adding}Leave both empty if the camera asks for none.{:else if saved && !forget}Leave them empty to keep the saved ones, also when the address changes.{/if}
        Type them exactly as they are on the camera, special characters included.</p>
      {#if onvif}
        <p class="muted tiny">Many cameras have ONVIF switched off at first, and some want a user of its own for it. Both are in the camera's own settings.</p>
        <button class="btn btn-ghost btn-sm look" type="button" onclick={look} disabled={looking || !address.trim()} data-testid="onvif-look">
          {looking ? 'Asking the camera' : found ? 'Ask again' : 'Find its streams'}</button>
        {#if found}
          <fieldset data-testid="onvif-streams"><legend>Stream</legend>
            {#each found as s (s.url)}<label class="check"><input type="radio" name="stream" value={s.url} bind:group={url} />{s.name}</label>{/each}
          </fieldset>
        {/if}
      {:else}<p class="muted tiny">A camera served on the printer's own machine: use <code>printer</code> as its host, as in
        <code>rtsp://printer:8554/stream</code>, and it follows the printer's address, also through OpenPrintHQ Link.</p>{/if}
    {:else}
      <p class="muted tiny">This is the printer's own camera. Its address comes from the printer, so only its label changes here.</p>
    {/if}
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </form>
  {#snippet footer()}
    <button class="btn btn-ghost btn-sm" type="button" onclick={() => onclose()} disabled={busy}>Cancel</button>
    <button class="btn btn-primary btn-sm" type="submit" form="camera-form" disabled={busy || looking || (onvif && !found)} data-testid="camera-save">
      {busy ? (adding ? 'Adding' : 'Saving') : (adding ? 'Add camera' : 'Save')}
    </button>
  {/snippet}
</ModalShell>

<style>
  .f { display: flex; flex-direction: column; gap: 12px; }
  .f label { display: flex; flex-direction: column; gap: 4px; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); min-width: 0; }
  .f input { font: inherit; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .f input.mono { font-family: var(--ah-font-mono, ui-monospace, monospace); font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .f label.check { flex-direction: row; align-items: center; gap: 8px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .ah-seg, .look { align-self: flex-start; }
  fieldset { border: 1px solid var(--ophq-border); border-radius: 10px; padding: 8px 12px; margin: 0; display: flex; flex-direction: column; gap: 6px; }
  legend { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); padding: 0 4px; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
  .two .input { width: 100%; min-width: 0; }
  .pw { display: flex; align-items: center; gap: 4px; }
  .pw .input { flex: 1; }
  .tiny { font-size: 0.82rem; line-height: 1.5; margin: 0; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0; }
</style>
