<script>
  // A printer's cameras: its own, the engine's external camera, and any added by address (a chamber or nozzle
  // camera, say). Each can be labelled and switched off; added ones can be changed and removed. The list is the
  // same one the live view switches between (printerCameras.svelte.js), so the two always agree.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import CameraDialog from '#lib/components/CameraDialog.svelte';
  import { printerCameras } from '#lib/printerCameras.svelte.js';
  import { kindLabel } from '#lib/cameraChoice.js';

  let { printerId, printerName = '' } = $props();

  const cams = $derived(printerCameras(printerId));
  const looks = $derived((cams.list || []).find((c) => c.checks));   // the one the farm's own checks look through
  let busy = $state(null);
  let error = $state(null);
  let dialog = $state(null);   // null | { camera: null | camera }

  async function act(c, fn, failText) {
    busy = c.stream_name; error = null;
    try { await fn(); await cams.load(true); }
    catch (e) { error = e?.message || failText; }
    finally { busy = null; }
  }
  const toggle = (c) => act(c, () => (c.kind === 'extra'
    ? api.updateCamera(c.id, { enabled: !c.enabled })
    : api.setOwnCamera(printerId, c.kind, { enabled: !c.enabled })), 'Could not change the camera.');
  const remove = (c) => act(c, () => api.deleteCamera(c.id), 'Could not remove the camera.');

  async function saved() { dialog = null; await cams.load(true); }

  const tone = (s) => (s === 'ONLINE' ? 'ok' : s === 'OFFLINE' ? 'danger' : '');
  const label = (s) => ({ ONLINE: 'Online', OFFLINE: 'Offline', DISABLED: 'Off', UNKNOWN: 'Not checked yet' }[s] || s);
  const where = (c) => (c.source === 'engine' ? 'through the printer' : c.source || '');
</script>

<div class="card cams">
  <div class="chead">
    <span class="ctitle">Cameras</span>
    <span class="sp"></span>
    <button data-needs="control" class="btn btn-sm" type="button" onclick={() => (dialog = { camera: null })} data-testid="camera-add">
      <Icon name="plus" size={15} />Add camera
    </button>
  </div>

  {#if cams.list === null}
    <p class="muted pad">Loading cameras</p>
  {:else if cams.list.length === 0}
    <p class="muted pad">No cameras for this printer yet. Add one by its stream address, such as a chamber or nozzle camera.</p>
  {:else}
    <ul class="list">
      {#each cams.list as c (c.stream_name)}
        {@const showing = cams.enabled.length > 1 && cams.current?.stream_name === c.stream_name}
        <li data-testid="camera-row">
          <div class="who">
            <span class="nm">{c.camera_name}{#if showing}<span class="showing">in the live view</span>{/if}</span>
            <span class="src mono">{kindLabel(c.kind)}{where(c) ? ', ' + where(c) : ''}</span>
          </div>
          <span class="chip {tone(c.state)}">{label(c.state)}</span>
          <button data-needs="control" class="btn btn-ghost btn-sm" type="button" disabled={busy === c.stream_name}
                  onclick={() => (dialog = { camera: c })} aria-label="Edit {c.camera_name}">Edit</button>
          <button data-needs="control" class="btn btn-ghost btn-sm" type="button" disabled={busy === c.stream_name} onclick={() => toggle(c)}>
            {c.enabled ? 'Switch off' : 'Switch on'}
          </button>
          {#if c.kind === 'extra'}
            <button data-needs="control" class="btn btn-ghost btn-sm danger" type="button" disabled={busy === c.stream_name} onclick={() => remove(c)}>Remove</button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if cams.list.length > 1 && looks}<p class="muted pad looks" data-testid="camera-looks">Plate checks, end photos and timelapses use {looks.camera_name}.</p>{/if}
  {/if}
  {#if error || cams.error}<p class="err pad">{error || cams.error}</p>{/if}
</div>

{#if dialog}
  <CameraDialog {printerId} {printerName} camera={dialog.camera} onclose={() => (dialog = null)} onsaved={saved} />
{/if}

<style>
  .cams { padding: 0; overflow: hidden; }
  .chead { display: flex; align-items: center; gap: 10px; padding: 14px 16px 10px; }
  .ctitle { font-family: var(--ah-font-display); font-size: calc(16px * var(--ophq-text-scale, 1)); font-weight: 600; color: var(--ah-text); }
  .sp { flex: 1; }
  .pad { padding: 0 16px 14px; margin: 0; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .list { list-style: none; margin: 0; padding: 0 0 4px; }
  .list li { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--ah-row-line); flex-wrap: wrap; }
  .who { flex: 1; min-width: 140px; display: flex; flex-direction: column; }
  .nm { font-weight: 600; font-size: calc(14px * var(--ophq-text-scale, 1)); display: flex; align-items: center; gap: 8px; }
  .showing { font-weight: 500; font-size: calc(11px * var(--ophq-text-scale, 1)); color: var(--ah-chip-ok-text); border: 1px solid var(--ah-chip-ok-line);
             background: var(--ah-chip-ok-bg); border-radius: 999px; padding: 0 7px; }
  .src { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .looks { padding-top: 10px; border-top: 1px solid var(--ah-row-line); }
  .danger { color: var(--ophq-danger); }
  .err { color: var(--ophq-danger); font-size: calc(13px * var(--ophq-text-scale, 1)); }
</style>
