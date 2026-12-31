<script>
  // OpenPrintHQ Farm, advanced Klipper tuning panel (#24).
  // Surfaces common Klipper/Voron tuning routines as one-click actions that
  // send the right g-code via the engine's raw-gcode route (POST /printers/
  // {id}/gcode) or the dedicated level/emergency-stop routes. Every action that
  // moves, heats, or writes config is confirm-gated. Shown only for Klipper
  // printers, and only while connected.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';

  // controls: status.klipper_controls, what this printer's own config offers
  // (engine services/klipper/controls.py). A button for a module the config
  // doesn't have is not shown: a U1 has no QUAD_GANTRY_LEVEL. null (an older
  // engine) keeps the generic set.
  let { printerId, connected = false, printing = false, controls = null } = $props();
  const known = $derived(!!controls);
  const level = $derived(known ? controls.level : { command: null, label: 'QGL or level' });
  const hasMesh = $derived(!known || !!controls.bed_mesh);
  const hasShaper = $derived(!known || !!controls.input_shaper);
  const zApply = $derived(known ? controls.z_offset_apply : 'Z_OFFSET_APPLY_ENDSTOP');
  const tools = $derived(known && (controls.extruders || []).length ? controls.extruders : ['extruder']);
  let pidTool = $state('extruder');

  let nozzleTarget = $state(240);
  let bedTarget = $state(60);
  let paValue = $state(0.040);
  let speedFactor = $state(100);
  let flowFactor = $state(100);

  let pending = $state(null);   // { label, run, danger }
  let busy = $state(false);
  let msg = $state(null);       // { kind:'ok'|'err', text }

  function ask(label, run, danger = false) { pending = { label, run, danger }; msg = null; }
  function cancel() { pending = null; }
  async function confirm() {
    if (!pending) return;
    busy = true;
    try { await pending.run(); msg = { kind: 'ok', text: pending.label + ', sent.' }; }
    catch (e) { msg = { kind: 'err', text: e.message || 'command failed' }; }
    finally { busy = false; pending = null; }
  }

  const g = (cmd) => () => api.sendGcode(printerId, cmd);

  // Speed and flow say what was set, and the printer's reason when it did not take it.
  async function factor(what, code, value) {
    busy = true; msg = null;
    try { await api.sendGcode(printerId, `${code} S${value}`); msg = { at: 'factors', kind: 'ok', text: `${what} set to ${value} %.` }; }
    catch (e) { msg = { at: 'factors', kind: 'err', text: e.message || `${what} was not changed.` }; }
    finally { busy = false; }
  }

  // Babystep Z is instantaneous & tiny, no confirm, fire directly.
  let zBusy = $state(false);
  async function babystep(delta) {
    zBusy = true; msg = null;
    try { await api.sendGcode(printerId, `SET_GCODE_OFFSET Z_ADJUST=${delta} MOVE=1`); msg = { at: 'z', kind: 'ok', text: `Z offset ${delta > 0 ? '+' : ''}${delta} mm` }; }
    catch (e) { msg = { at: 'z', kind: 'err', text: e.message || 'The Z offset was not changed.' }; }
    finally { zBusy = false; }
  }
</script>

<!-- What a button did, beside it: the panel is long. -->
{#snippet said(at)}{#if msg && msg.at === at}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'} role="status">{msg.text}</p>{/if}{/snippet}

<div class="card card-pad ktune">
  <div class="kh">
    <span class="eyebrow">Klipper tuning</span>
    {#if printing}<span class="chip warn">printing, only speed, flow and Z offset</span>{:else if !connected}<span class="chip">offline</span>{/if}
  </div>
  <p class="muted intro">Common Klipper calibration routines. Each runs on the printer, watch it while it moves. Persist results with <b>Save config</b> (this restarts firmware).</p>

  <fieldset class="grp" disabled={!connected || printing || busy}>
    <span class="gl">Homing &amp; leveling</span>
    <div class="btns">
      <button class="btn btn-ghost btn-sm" onclick={() => ask('Home all axes (G28)', g('G28'))}>Home all</button>
      {#if !known || level}
        <button class="btn btn-ghost btn-sm" onclick={() => ask(level?.label || 'Level', () => api.klipperLevel(printerId))}>{level?.label || 'QGL or level'}</button>
      {/if}
      {#if hasMesh}
        <button class="btn btn-ghost btn-sm" onclick={() => ask('Bed mesh calibrate', g('BED_MESH_CALIBRATE'))}>Bed mesh</button>
      {/if}
    </div>
  </fieldset>

  <fieldset class="grp" disabled={!connected || printing || busy}>
    <span class="gl">PID calibration</span>
    <div class="row">
      {#if tools.length > 1}
        <label>Tool
          <select class="input sm" bind:value={pidTool}>
            {#each tools as t, i (t)}<option value={t}>T{i}</option>{/each}
          </select>
        </label>
      {/if}
      <label>Nozzle °C <input class="input sm" type="number" min="150" max="300" bind:value={nozzleTarget} /></label>
      <button class="btn btn-ghost btn-sm" onclick={() => ask(`PID calibrate ${tools.length > 1 ? 'T' + tools.indexOf(pidTool) : 'hotend'} @ ${nozzleTarget}°C`, g(`PID_CALIBRATE HEATER=${tools.includes(pidTool) ? pidTool : tools[0]} TARGET=${nozzleTarget}`), true)}>Run</button>
    </div>
    <div class="row">
      <label>Bed °C <input class="input sm" type="number" min="40" max="120" bind:value={bedTarget} /></label>
      <button class="btn btn-ghost btn-sm" onclick={() => ask(`PID calibrate bed @ ${bedTarget}°C`, g(`PID_CALIBRATE HEATER=heater_bed TARGET=${bedTarget}`), true)}>Run</button>
    </div>
    <p class="muted tiny">Heats to target and cycles the heater. Follow with <b>Save config</b> to keep the result.</p>
  </fieldset>

  <!-- Speed and flow used to live on the old jog panel, which the new control
       cluster replaced. They are the two knobs worth reaching for mid-print, so
       they are NOT disabled while printing the way the calibration groups are. -->
  <fieldset class="grp" disabled={!connected || busy}>
    <span class="gl">Live factors</span>
    <div class="row">
      <label>Speed <input class="input sm" type="number" min="10" max="300" step="5" bind:value={speedFactor} /> %</label>
      <button class="btn btn-ghost btn-sm" onclick={() => factor('Speed', 'M220', speedFactor)}>Set</button>
      <label>Flow <input class="input sm" type="number" min="50" max="200" step="1" bind:value={flowFactor} /> %</label>
      <button class="btn btn-ghost btn-sm" onclick={() => factor('Flow', 'M221', flowFactor)}>Set</button>
    </div>
    <p class="muted tiny">Safe to change while a print is running, both take effect immediately.</p>
    {@render said('factors')}
  </fieldset>

  <fieldset class="grp" disabled={!connected || printing || busy}>
    <span class="gl">Pressure advance</span>
    <div class="row">
      <label>Advance <input class="input sm" type="number" min="0" max="1" step="0.001" bind:value={paValue} /></label>
      <button class="btn btn-ghost btn-sm" onclick={() => ask(`Set pressure advance = ${paValue}`, g(`SET_PRESSURE_ADVANCE ADVANCE=${paValue}`))}>Apply</button>
    </div>
    <p class="muted tiny">Applies for this session. Put the winning value in your printer config to make it permanent.</p>
  </fieldset>

  {#if hasShaper}
  <fieldset class="grp" disabled={!connected || printing || busy}>
    <span class="gl">Resonance / input shaper</span>
    <div class="btns">
      <button class="btn btn-ghost btn-sm" onclick={() => ask('Input shaper calibrate (needs accelerometer)', g('SHAPER_CALIBRATE'), true)}>Calibrate shaper</button>
    </div>
    <p class="muted tiny">Uses the accelerometer in this printer's config ([resonance_tester]).</p>
  </fieldset>
  {/if}

  <!-- For the first layer of a running print, so open while it prints. -->
  <fieldset class="grp" disabled={!connected || busy}>
    <span class="gl">Live Z offset (babystep)</span>
    <div class="row zrow">
      <button class="btn btn-ghost btn-sm" onclick={() => babystep(-0.05)} disabled={zBusy}>−0.05</button>
      <button class="btn btn-ghost btn-sm" onclick={() => babystep(-0.01)} disabled={zBusy}>−0.01</button>
      <button class="btn btn-ghost btn-sm" onclick={() => babystep(0.01)} disabled={zBusy}>+0.01</button>
      <button class="btn btn-ghost btn-sm" onclick={() => babystep(0.05)} disabled={zBusy}>+0.05</button>
    </div>
    {@render said('z')}
    {#if zApply}
      <div class="btns">
        <button class="btn btn-ghost btn-sm" disabled={printing} onclick={() => ask(zApply === 'Z_OFFSET_APPLY_PROBE' ? 'Persist Z offset to the probe (then Save config)' : 'Persist Z offset to the endstop (then Save config)', () => api.sendGcode(printerId, zApply))}>{zApply === 'Z_OFFSET_APPLY_PROBE' ? 'Apply Z to probe' : 'Apply Z to endstop'}</button>
      </div>
    {/if}
  </fieldset>

  <!-- A firmware restart, and saving, which ends in one, stops a running print for good. -->
  <fieldset class="grp" disabled={!connected || busy}>
    <span class="gl">Firmware</span>
    <div class="btns">
      <button class="btn btn-ghost btn-sm" disabled={printing} onclick={() => ask('Firmware restart', g('FIRMWARE_RESTART'))}>Firmware restart</button>
      <button class="btn btn-ghost btn-sm" disabled={printing} onclick={() => ask('Save config (restarts firmware)', g('SAVE_CONFIG'), true)}>Save config</button>
      <button class="btn btn-danger btn-sm" onclick={() => ask('EMERGENCY STOP (M112)', () => api.klipperEmergencyStop(printerId), true)}>⨯ Emergency stop</button>
    </div>
    {#if printing}<p class="muted tiny">Both restart the printer's firmware, which ends the print. They open when it is done.</p>{/if}
  </fieldset>

  {#if pending}
    <div class="confirm {pending.danger ? 'danger' : ''}">
      <span>Send <b>{pending.label}</b> to the printer?</span>
      <div class="cbtns">
        <button class="btn {pending.danger ? 'btn-danger' : 'btn-primary'} btn-sm" onclick={confirm} disabled={busy}>{busy ? 'Sending' : 'Send'}</button>
        <button class="btn btn-ghost btn-sm" onclick={cancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  {/if}
  {@render said()}
</div>

<style>
  .ktune { margin-top: 1.2rem; }
  .kh { display: flex; align-items: center; justify-content: space-between; }
  .intro { font-size: 0.86rem; margin: 0.3rem 0 1rem; max-width: 70ch; }
  .grp { border: none; border-top: 1px solid var(--ophq-border); padding: 0.8rem 0 0.2rem; margin: 0; display: block; }
  .grp[disabled] { opacity: 0.5; }
  .gl { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin-bottom: 0.5rem; }
  .btns { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .row { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 0.4rem; }
  .row label { display: flex; align-items: center; gap: 0.4rem; font-size: 0.84rem; color: var(--ophq-text-2); }
  .input.sm { max-width: 90px; padding: 0.3rem 0.4rem; }
  .zrow { gap: 0.4rem; }
  .tiny { font-size: 0.76rem; margin: 0.3rem 0 0; }
  .confirm { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: 1rem; padding: 0.7rem 0.9rem; border: 1px solid var(--ophq-primary); border-radius: var(--radius-sm); background: var(--ophq-primary-dim); font-size: 0.88rem; flex-wrap: wrap; }
  .confirm.danger { border-color: var(--ophq-danger); background: rgba(230,103,103,0.08); }
  .cbtns { display: flex; gap: 0.4rem; }
  .ok-msg { color: var(--ophq-success); font-size: 0.86rem; margin: 0.7rem 0 0; }
  .err { color: var(--ophq-danger); font-size: 0.86rem; margin: 0.7rem 0 0; }
</style>
