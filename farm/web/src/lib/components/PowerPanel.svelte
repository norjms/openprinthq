<script>
  // OpenPrintHQ Farm, smart-plug power control + energy metering for one printer
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import { exampleIp, printerList, printerSubnet } from '#lib/subnet.js';

  let { printerId } = $props();

  let plug = $state(null);      // associated SmartPlug or null
  let status = $state(null);    // live { state, reachable, energy:{power,today,total,...} }
  let loading = $state(true);
  let loadFailed = $state(false);
  let acting = $state(false);
  let msg = $state(null);
  let poll = null;
  let farmPrinters = $state([]);   // for the Tasmota IP hint: this printer's subnet
  const plugIpHint = $derived(exampleIp(printerSubnet(farmPrinters, printerId), 60));

  // add-plug form
  let adding = $state(false);
  let f = $state({ name: '', ip_address: '', auto_off: true, off_delay_minutes: 5, off_delay_mode: 'time', off_temp_threshold: 70 });

  async function load() {
    loading = true; msg = null; loadFailed = false;
    api.printers().then((r) => (farmPrinters = printerList(r))).catch(() => {});
    try {
      plug = await api.plugByPrinter(printerId);
      if (plug && plug.id) await refreshStatus();
      else plug = null;
    } catch (e) {
      // Swallowing this made a failed lookup indistinguishable from "no plug
      // configured": the panel offered the add form, Remove never rendered
      // because it needs a loaded plug, and the only clue was the server
      // rejecting the add as a duplicate. Say what actually happened.
      plug = null;
      loadFailed = true;
      msg = { kind: 'err', text: `Could not load this printer's plug: ${e.message || 'request failed'}` };
    } finally { loading = false; }
  }

  // Remove by printer, for when the plug cannot be loaded but the server still
  // says one is assigned. Without this the only way out was editing the database.
  async function forceRemoveByPrinter() {
    if (!confirm('Remove the plug currently assigned to this printer?')) return;
    acting = true; msg = null;
    try {
      const existing = await api.plugByPrinter(printerId).catch(() => null);
      if (existing?.id) await api.plugDelete(existing.id);
      plug = null; status = null; loadFailed = false;
      msg = { kind: 'ok', text: 'Removed. You can add a plug again now.' };
      await load();
    } catch (e) { msg = { kind: 'err', text: e.message || 'could not remove the assigned plug' }; }
    finally { acting = false; }
  }
  async function refreshStatus() {
    if (!plug?.id) return;
    try { status = await api.plugStatus(plug.id); } catch { status = null; }
  }

  $effect(() => {
    const _ = printerId;
    load();
    clearInterval(poll);
    poll = setInterval(() => { if (plug?.id && !acting) refreshStatus(); }, 12000);
    return () => clearInterval(poll);
  });

  const isOn = $derived((status?.state || plug?.last_state || '').toString().toUpperCase() === 'ON');
  const watts = $derived(status?.energy?.power);
  const kwhToday = $derived(status?.energy?.today);
  const kwhTotal = $derived(status?.energy?.total);
  // Many Tasmota plugs are a plain relay with no metering chip: they report
  // whether the relay is closed and nothing else. Three dashes under "Draw",
  // "Today" and "Total" read as a fault, so distinguish "this device cannot
  // measure" from "the measurement is missing". Only claim that once we have
  // actually heard from the device, since an unreachable plug tells us nothing.
  const noMetering = $derived(Boolean(status?.reachable) && status?.energy == null);

  let confirmOff = $state(false);
  let warn = $state('');        // what switching off now would do to the printer
  // The same words as the phone app's (backend mobile_farm.py). The engine refuses it too, until somebody said yes to this.
  async function askOff() {
    acting = true; warn = '';
    try {
      const s = plug.controls_printer_power === false ? null : await api.printerStatus(printerId);
      const hot = s?.connected ? Math.round(Math.max(s.temperatures?.nozzle ?? 0, s.temperatures?.nozzle_2 ?? 0)) : 0;
      if (s?.connected && ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'].includes(s.state)) warn = 'This printer has a print on it. Switching it off ends that print, and it cannot be resumed.';
      else if (hot >= 50) warn = `The nozzle is still at ${hot}°C, and its fan stops with the power. Let it cool down first.`;
    } catch { warn = 'The farm could not see what this printer is doing. Look at it before you switch it off.'; }
    finally { acting = false; confirmOff = true; }
  }
  async function control(action) {
    acting = true; msg = null;
    try {
      await api.plugControl(plug.id, action, action === 'off' && !!warn);
      await refreshStatus();
    } catch (e) { msg = { kind: 'err', text: e.message || 'control failed' }; }
    finally { acting = false; confirmOff = false; }
  }
  async function toggleCountEnergy() {
    acting = true; msg = null;
    try { plug = await api.plugUpdate(plug.id, { count_energy: !plug.count_energy }); }
    catch (e) { msg = { kind: 'err', text: e.message || 'could not update' }; }
    finally { acting = false; }
  }
  async function toggleAutoOff() {
    acting = true; msg = null;
    try { plug = await api.plugUpdate(plug.id, { auto_off: !plug.auto_off }); }
    catch (e) { msg = { kind: 'err', text: e.message || 'could not update' }; }
    finally { acting = false; }
  }
  async function removePlug() {
    acting = true; msg = null;
    try { await api.plugDelete(plug.id); plug = null; status = null; }
    catch (e) { msg = { kind: 'err', text: e.message || 'could not remove' }; }
    finally { acting = false; }
  }
  async function createPlug() {
    if (!f.name.trim() || !/^\d{1,3}(\.\d{1,3}){3}$/.test(f.ip_address)) {
      msg = { kind: 'err', text: 'Name and a valid Tasmota IP are required.' }; return;
    }
    acting = true; msg = null;
    try {
      plug = await api.plugCreate({
        name: f.name.trim(), plug_type: 'tasmota', ip_address: f.ip_address,
        printer_id: printerId, enabled: true, auto_on: true,
        auto_off: f.auto_off, off_delay_mode: f.off_delay_mode,
        off_delay_minutes: Number(f.off_delay_minutes) || 5,
        off_temp_threshold: Number(f.off_temp_threshold) || 70
      });
      adding = false;
      await refreshStatus();
    } catch (e) { msg = { kind: 'err', text: e.message || 'could not add plug' }; }
    finally { acting = false; }
  }

  const autoOffLabel = $derived(!plug ? '' :
    !plug.auto_off ? 'Auto power-off is off'
    : plug.off_delay_mode === 'temperature'
      ? `Auto power-off after a print, when the nozzle is below ${plug.off_temp_threshold}°C`
      : `Auto power-off ${plug.off_delay_minutes} min after a print`);
</script>

<div class="card card-pad power">
  <div class="flex between center">
    <h3>Power</h3>
    {#if plug}
      <span class="chip {isOn ? 'ok' : ''}">{status && !status.reachable ? 'unreachable' : isOn ? 'on' : 'off'}</span>
    {/if}
  </div>

  {#if loading}
    <p class="muted">Loading</p>
  {:else if plug}
    <div class="pgrid">
      {#if noMetering}
        <p class="muted tiny nometer">
          This plug switches power but does not measure it, so there is no usage to show.
          Energy figures need a plug with a built-in power monitor.
        </p>
      {:else}
        <div class="pm"><span class="muted">Draw</span><b>{watts != null ? Math.round(watts) + ' W' : ''}</b></div>
        <div class="pm"><span class="muted">Today</span><b>{kwhToday != null ? kwhToday.toFixed(2) + ' kWh' : ''}</b></div>
        <div class="pm"><span class="muted">Total</span><b>{kwhTotal != null ? kwhTotal.toFixed(1) + ' kWh' : ''}</b></div>
      {/if}
    </div>
    <div class="prow">
      <span class="mono muted plabel">{plug.name}</span>
      <div class="flex gap center">
        {#if isOn}
          {#if confirmOff}
            <span class="muted tiny">Cut power?</span>
            <button class="btn btn-danger btn-sm" onclick={() => control('off')} disabled={acting}>{warn ? 'Switch off anyway' : 'Confirm'}</button>
            <button class="btn btn-ghost btn-sm" onclick={() => (confirmOff = false)}>Keep on</button>
          {:else}
            <button data-needs="control" class="btn btn-ghost btn-sm" onclick={askOff} disabled={acting}>Turn off</button>
          {/if}
        {:else}
          <button data-needs="control" class="btn btn-primary btn-sm" onclick={() => control('on')} disabled={acting}>Turn on</button>
        {/if}
      </div>
    </div>
    {#if confirmOff && warn}<p class="err" role="alert">{warn}</p>{/if}
    <label class="opt" data-needs="control">
      <input type="checkbox" checked={plug.auto_off} onchange={toggleAutoOff} disabled={acting} />
      <span>{autoOffLabel}</span>
    </label>
    {#if plug.count_energy !== undefined}
      <label class="opt" data-needs="control">
        <input type="checkbox" checked={plug.count_energy} onchange={toggleCountEnergy} disabled={acting} />
        <span>Count its electricity in print costs</span>
      </label>
    {/if}
    <button data-needs="control" class="link-btn" onclick={removePlug} disabled={acting}>Remove plug</button>
  {:else if adding}
    <div class="form">
      <div class="fld"><label for="pn">Name</label><input id="pn" class="input" bind:value={f.name} placeholder="Printer plug" /></div>
      <div class="fld"><label for="pip">Tasmota IP</label><input id="pip" class="input" bind:value={f.ip_address} placeholder={plugIpHint} /></div>
      <label class="opt"><input type="checkbox" bind:checked={f.auto_off} /><span>Auto power-off after a print</span></label>
      {#if f.auto_off}
        <div class="fld inline">
          <label for="pd">after</label>
          <input id="pd" class="input sm" type="number" min="0" max="60" bind:value={f.off_delay_minutes} /><span class="muted">min</span>
        </div>
      {/if}
      <div class="flex gap">
        <button class="btn btn-primary btn-sm" onclick={createPlug} disabled={acting}>{acting ? 'Adding' : 'Add plug'}</button>
        <button class="btn btn-ghost btn-sm" onclick={() => (adding = false)}>Cancel</button>
      </div>
      {#if msg?.kind === 'err' && /already has/i.test(msg.text || '')}
        <!-- The add was refused because a plug is assigned but could not be
             shown. Offer the way out here, where the problem is visible. -->
        <p class="tiny muted">
          A plug is already assigned to this printer but could not be loaded.
        </p>
        <button class="btn btn-danger btn-sm" onclick={forceRemoveByPrinter} disabled={acting}>
          Remove the assigned plug
        </button>
      {/if}
    </div>
  {:else if loadFailed}
    <p class="muted">
      A plug may be assigned to this printer, but it could not be loaded. Adding a new one
      will be refused until the existing assignment is removed.
    </p>
    <div class="flex gap">
      <button class="btn btn-ghost btn-sm" onclick={load} disabled={acting}>Retry</button>
      <button data-needs="control" class="btn btn-danger btn-sm" onclick={forceRemoveByPrinter} disabled={acting}>Remove the assigned plug</button>
    </div>
  {:else}
    <p class="muted">No smart plug linked. Add a Tasmota plug for real power control, live watts, and auto power-off after prints.</p>
    <button data-needs="control" class="btn btn-ghost btn-sm" onclick={() => (adding = true)}>Link smart plug</button>
  {/if}
  {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
</div>

<style>
  .power { margin-top: 1.2rem; }
  .power h3 { margin: 0; font-size: 1.05rem; }
  .pgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.8rem; margin: 0.9rem 0; }
  .pm { display: flex; flex-direction: column; gap: 0.2rem; }
  .pm b { font-family: var(--ah-font-display); font-weight: 500; letter-spacing: -0.03em; font-size: calc(22px * var(--ophq-text-scale, 1)); font-variant-numeric: tabular-nums; }
  .prow { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-top: 0.4rem; border-top: 1px solid var(--ophq-border-soft); }
  .plabel { font-size: 0.82rem; }
  .opt { display: flex; align-items: center; gap: 0.5rem; margin: 0.7rem 0 0.3rem; font-size: 0.88rem; color: var(--ophq-text-2); cursor: pointer; }
  .opt input { width: auto; accent-color: var(--ophq-primary); }
  .link-btn { background: none; border: none; color: var(--ophq-muted); font-size: 0.8rem; cursor: pointer; padding: 0; text-decoration: underline; }
  .form { display: flex; flex-direction: column; gap: 0.6rem; margin-top: 0.6rem; }
  .fld { display: flex; flex-direction: column; gap: 0.3rem; }
  .fld.inline { flex-direction: row; align-items: center; gap: 0.5rem; }
  .fld label { font-size: 0.82rem; color: var(--ophq-text-2); }
  .input.sm { max-width: 90px; }
  .tiny { font-size: 0.8rem; }
  .ok-msg { color: var(--ophq-success); font-size: 0.9rem; margin: 0.6rem 0 0; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; margin: 0.6rem 0 0; }
  .nometer { margin: 0.2rem 0 0.4rem; line-height: 1.4; }
</style>
