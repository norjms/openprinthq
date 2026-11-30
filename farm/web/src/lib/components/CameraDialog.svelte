<script>
  // Add a camera to a printer, or change one: its label, and for a camera added by address, the address.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '$lib/api';
  import ModalShell from '$lib/components/ModalShell.svelte';
  import { cameraFormError } from '$lib/cameraChoice.js';

  // camera: null to add one; else the camera from the list.
  let { printerId, printerName = '', camera = null, onclose = () => {}, onsaved = () => {} } = $props();

  const adding = !camera;
  const byAddress = adding || camera.kind === 'extra';
  let name = $state(camera ? camera.camera_name : '');
  // An added camera's address is not sent back with its password, so it is only changed when typed in again.
  let url = $state('');
  let busy = $state(false);
  let err = $state(null);

  async function save(e) {
    e?.preventDefault();
    err = cameraFormError(name, url, { needUrl: adding || (byAddress && url.trim() !== '') });
    if (err) return;
    busy = true;
    try {
      if (adding) await api.addCamera(printerId, name.trim(), url.trim());
      else if (camera.kind === 'extra') {
        await api.updateCamera(camera.id, url.trim() ? { name: name.trim(), url: url.trim() } : { name: name.trim() });
      } else await api.setOwnCamera(printerId, camera.kind, { name: name.trim() });
      onsaved();
    } catch (e2) {
      err = e2?.message || (adding ? 'Could not add the camera.' : 'Could not change the camera.');
      busy = false;
    }
  }
</script>

<ModalShell title={adding ? 'Add a camera' : 'Edit camera'} subtitle={printerName} width="480px" {busy} {onclose}>
  <form class="f" onsubmit={save} id="camera-form">
    <label>Label
      <input class="input" bind:value={name} maxlength="60" placeholder="Nozzle cam" autocomplete="off" data-testid="camera-label" />
    </label>
    {#if byAddress}
      <label>Stream address
        <input class="input mono" bind:value={url} autocomplete="off" spellcheck="false" data-testid="camera-url"
               placeholder={adding ? 'rtsp://camera.local:554/stream1' : (camera.source || 'rtsp://camera.local:554/stream1')} />
      </label>
      {#if !adding}<p class="muted tiny">Leave the address empty to keep the one it has.</p>{/if}
      <p class="muted tiny">A camera served on the printer's own machine: use <code>printer</code> as its host, as in
        <code>rtsp://printer:8554/stream</code>, and it follows the printer's address, also through OpenPrintHQ Link.</p>
    {:else}
      <p class="muted tiny">This is the printer's own camera. Its address comes from the printer, so only its label changes here.</p>
    {/if}
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </form>
  {#snippet footer()}
    <button class="btn btn-ghost btn-sm" type="button" onclick={() => onclose()} disabled={busy}>Cancel</button>
    <button class="btn btn-primary btn-sm" type="submit" form="camera-form" disabled={busy} data-testid="camera-save">
      {busy ? (adding ? 'Adding' : 'Saving') : (adding ? 'Add camera' : 'Save')}
    </button>
  {/snippet}
</ModalShell>

<style>
  .f { display: flex; flex-direction: column; gap: 12px; }
  .f label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ah-text-2); }
  .f input { font: inherit; font-size: 14px; }
  .f input.mono { font-family: var(--ah-font-mono, ui-monospace, monospace); font-size: 13px; }
  .tiny { font-size: 0.82rem; line-height: 1.5; margin: 0; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0; }
</style>
