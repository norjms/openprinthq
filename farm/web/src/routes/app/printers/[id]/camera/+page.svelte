<script>
  import Icon from '#lib/components/AppIcon.svelte';
  // OpenPrintHQ Farm, standalone fullscreen camera view, opened in its own tab: the live stream, which can be zoomed
  // into, and under it what the printer is doing. A double-click leaves full screen, or closes the tab.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { base as basePath } from '#lib/base.js';
  import { page } from '$app/state';
  import { ZoomStage, PrintLine } from 'openprinthq-ui';
  import { api } from '#lib/api.js';
  import { displayState, jobOf } from '#lib/printerState.js';
  import PrinterStatus from '#lib/components/PrinterStatus.svelte';
  import { printerAlarms } from '#lib/printerErrors.js';
  import CameraStream from '#lib/components/CameraStream.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import { printerCameras } from '#lib/printerCameras.svelte.js';

  const id = $derived(page.params.id);
  // The camera picked on the printer page (kept in this browser), else the printer's first one.
  const cams = $derived(printerCameras(id));
  const shown = $derived(cams.current);
  let tick = $state(0);
  let failing = $state(false);   // no picture right now; the stream goes on trying

  // WebRTC updates itself live, so this tick only drives the snapshot fallback.
  // At 5s that fallback pulled a full JPEG from the printer through the
  // control-plane twelve times a minute for what is a still
  // image, which is most of the bandwidth this design set out to avoid.
  $effect(() => {
    const t = setInterval(() => { tick += 1; if (cams.has !== true) cams.load(); }, 60000);
    return () => clearInterval(t);
  });

  let live = $state(null);
  let label = $state('');
  let whole = $state(false);     // the browser itself is full screen
  let alarms = $state({});
  const read = () => { const pid = id; return api.printerStatus(pid).then((s) => { if (pid === id) live = s; }).catch(() => {}); };
  const readAlarms = async () => { alarms = await printerAlarms(basePath); };
  onMount(() => { readAlarms(); const t = setInterval(readAlarms, 15000); return () => clearInterval(t); });
  $effect(() => {
    const pid = id;
    api.printer(pid).then((p) => { label = p?.name || ''; }).catch(() => {});
    read();
    const t = setInterval(read, 10000);
    return () => clearInterval(t);
  });
  const doing = $derived(displayState(id, live));
  const job = $derived(jobOf(live));
  const working = $derived(['printing', 'paused'].includes(doing.key));
  const deg = (what, v) => (v == null ? '' : `${what} ${Math.round(v)}°C`);

  function fullScreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
  function leave() { if (document.fullscreenElement) document.exitFullscreen(); else closeTab(); }

  function closeTab() {
    // This view is always opened via window.open(), so it can close itself.
    window.close();
  }
</script>

<PageTitle page="Camera" />

<svelte:document onfullscreenchange={() => (whole = !!document.fullscreenElement)} />

<div class="cam-full">
  <div class="cam-stage">
  <button class="cam-x cam-f" type="button" onclick={fullScreen} aria-label={whole ? 'Leave full screen' : 'Full screen'} title={whole ? 'Leave full screen (or double-click)' : 'Full screen'}><Icon name="expand" size={18} /></button>
  <button class="cam-x" type="button" onclick={closeTab} aria-label="Close camera tab" title="Close tab"><Icon name="x" size={18} /></button>
  {#if cams.has === false}
    <div class="cam-msg">{cams.list?.length ? "This printer's camera is switched off. You can switch it on" : 'This printer has no camera. You can add one'} on the printer's page, under Cameras.</div>
  {:else if cams.show}
    {#if failing}<div class="cam-msg over" role="status">The camera is not answering. The printer may be offline. Still trying.</div>{/if}
    {#if cams.enabled.length > 1}
      <div class="cam-sw" role="group" aria-label="Camera to show">
        {#each cams.enabled as c (c.stream_name)}
          <button type="button" class:on={shown?.stream_name === c.stream_name} aria-pressed={shown?.stream_name === c.stream_name}
                  onclick={() => cams.select(c.stream_name)}>{c.camera_name}</button>
        {/each}
      </div>
    {/if}
    <ZoomStage label="Camera picture. Zoom with the wheel or two fingers, drag to move, double-click to leave." ondblclick={leave}>
    {#key shown?.stream_name}
      <CameraStream printerId={id} camera={shown} {tick} mode="contain" alt="printer camera live view"
                    onerror={() => (failing = true)} onframe={() => (failing = false)} />
    {/key}
    </ZoomStage>
  {/if}
  </div>
  {#if live}
    <PrintLine name={live.name || label || 'Printer'} job={working ? job.name : ''}
               progress={working ? job.progress : null} left={working && job.eta ? `${job.eta} left` : ''}
               layer={working && live.total_layers ? `Layer ${live.layer_num ?? 0} of ${live.total_layers}` : ''}
               temps={[deg('Nozzle', live.temperatures?.nozzle), deg('Bed', live.temperatures?.bed), deg('Chamber', live.temperatures?.chamber)]} >
      {#snippet status()}<PrinterStatus {id} name={live.name || label} {live} alerts={alarms[id] || []} onchange={() => { read(); readAlarms(); }} />{/snippet}
    </PrintLine>
  {/if}
</div>

<style>
  /* Full-viewport black stage; escape the app shell's padding/max-width. */
  :global(body:has(.cam-full)) { margin: 0; }
  .cam-full {
    position: fixed; inset: 0; z-index: 100;
    background: var(--ah-page); display: flex; flex-direction: column;
    overflow: hidden;
  }
  .cam-stage { position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
  .cam-full :global(video), .cam-full :global(img) {
    max-width: none; max-height: none; width: 100%; height: 100%; aspect-ratio: auto; object-fit: contain;
    border: 0; border-radius: 0; box-shadow: none; background: transparent;
  }
  /* Hide the snapshot fallback's "reconnecting" chip / skeleton frame in the
     fullscreen tab, the stream fills the whole viewport on its own. */
  .cam-full :global(.recon) { display: none; }
  .cam-full :global(.wrap) { display: block; width: 100%; height: 100%; }
  .cam-x.cam-f { right: 4.2rem; }
  .cam-x {
    position: fixed; top: 1rem; right: 1rem; z-index: 101;
    width: 44px; height: 44px; border-radius: 50%;
    background: rgb(from var(--ah-field) r g b / 0.7); color: var(--ah-text); border: 1px solid var(--ah-field-line);
    font-size: 1.2rem; line-height: 1; cursor: pointer; display: flex; align-items: center; justify-content: center;
    backdrop-filter: blur(6px);
  }
  .cam-x:hover { border-color: rgba(255, 255, 255, 0.5); }
  .cam-sw {
    position: fixed; top: 1rem; left: 50%; transform: translateX(-50%); z-index: 101; display: flex; gap: 2px; padding: 3px;
    border-radius: 999px; background: rgb(from var(--ah-field) r g b / 0.7); border: 1px solid var(--ah-field-line); backdrop-filter: blur(6px);
  }
  .cam-sw button { border: 0; background: transparent; color: var(--ah-text-2); font: inherit; font-size: calc(13px * var(--ophq-text-scale, 1)); font-weight: 600;
                   padding: 4px 12px; border-radius: 999px; cursor: pointer; }
  .cam-sw button.on { background: var(--ah-accent-fill, var(--ah-accent)); color: var(--ah-on-accent); }
  .cam-msg.over { position: fixed; bottom: 1rem; left: 50%; transform: translateX(-50%); z-index: 101; border-radius: 999px;
                  background: rgb(from var(--ah-field) r g b / 0.7); border: 1px solid var(--ah-field-line); }
  .cam-msg { color: var(--ah-text-2); font-size: calc(15px * var(--ophq-text-scale, 1)); padding: 16px 22px; text-align: center; }
</style>
