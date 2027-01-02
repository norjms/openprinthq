<script>
  // One camera over the whole window: zoom into it, and under it what the printer is doing. Escape, a double-click
  // or the cross closes it.
  import { onMount } from 'svelte';
  import { PrintLine, ZoomStage } from 'openprinthq-ui';
  import CameraTile from './CameraTile.svelte';
  import PrinterStatus from './PrinterStatus.svelte';
  import { fmtTime } from '#lib/api.js';

  /** farm is what PrinterStatus takes beside the printer: checks, reasons, capabilities, onchange.
   *  @type {{ printer: any, tick: number, onclose: () => void, farm?: any }} */
  let { printer: p, tick, onclose, farm = {} } = $props();
  let box = $state(null);
  const deg = (what, v) => (v == null ? '' : `${what} ${Math.round(v)}°C`);
  onMount(() => {
    const from = document.activeElement;
    box.focus();
    return () => from?.focus?.();
  });
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && !document.querySelector(':popover-open')) onclose(); }} />

<div class="full" role="dialog" aria-modal="true" aria-label="Camera on {p.name}" tabindex="-1" bind:this={box}>
  <button type="button" class="x btn sm" onclick={onclose}>Close</button>
  <div class="stage"><ZoomStage label="Camera picture. Zoom with the wheel or two fingers, drag to move, double-click to close." ondblclick={onclose}>
    {#key p.name}<CameraTile name={p.name} {tick} whole />{/key}</ZoomStage></div>
  <PrintLine name={p.name} job={p.busy ? p.job || '' : ''} progress={p.busy ? p.progress ?? 0 : null}
             left={p.busy && p.eta_minutes != null ? `${fmtTime(p.eta_minutes * 60)} left` : ''} temps={[deg('Nozzle', p.nozzle_temp), deg('Bed', p.bed_temp)]}>
    {#snippet status()}<PrinterStatus {p} {...farm} />{/snippet}
  </PrintLine>
</div>

<style>
  .full { position: fixed; inset: 0; z-index: 120; display: flex; flex-direction: column; background: var(--ah-page, #131c23); outline: none; }
  .stage { flex: 1; min-height: 0; }
  .x { position: absolute; top: 14px; right: 14px; z-index: 3; }
</style>
