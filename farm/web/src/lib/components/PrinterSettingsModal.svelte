<script>
  import Icon from '#lib/components/AppIcon.svelte';
  // OpenPrintHQ Farm, per-printer settings, edited in a popup layer (not a route).
  // Persisted on the printer record in the database (source of truth) via PATCH.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import { removePrinter, removeQuestion, removeErrorText, REMOVE_EXPLAINER } from '#lib/removePrinter.js';
  import PresetSelect from '#lib/components/PresetSelect.svelte';
  import PrinterHardware from '#lib/components/PrinterHardware.svelte';
  import AutoClear from '#lib/components/AutoClear.svelte';
  import { klipperPickOptions } from '#lib/klipperControls.js';
  import { connectionChanges, connectionFields, connectionForm, connectionProblem, reachesAnew } from '#lib/printerConnection.js';
  import { KEY_HELP, keyProblem, shouldProbe } from '#lib/addPrinter.js';

  let {
    printerId, name = 'Printer', isKlipper = false,
    // The saved printer: its name, address, port, model and kind of connection.
    printer = null,
    chamberHeater = false, showFilamentPanel = true, showBedEjection = false, canEject = true,
    // Klipper: what the printer's own config offers (live status) and the
    // user's saved picks. The light / chamber sensor are only chosen without
    // asking when the config has exactly one; otherwise they are picked here.
    klipperControls = null, klipperOverrides = null, notes = '',
    onclose, onsave, ondelete, onalerts = () => {}
  } = $props();

  // Local editable copy, seeded from the record's current values.
  let cfg = $state({
    notes: notes || '',
    chamberHeater: !!chamberHeater,
    showFilamentPanel: showFilamentPanel !== false,
    showBedEjection: !!showBedEjection,
    light: klipperOverrides?.light || '',
    chamber: klipperOverrides?.chamber || ''
  });
  // What the farm knows the printer by. The saved access code or key is never shown.
  let conn = $state(connectionForm(printer));
  const fields = $derived(connectionFields(printer));
  let refused = $state('');      // the printer doesn't answer there, or turned the key away
  const kc = $derived(klipperControls);
  const lightOptions = $derived(klipperPickOptions(kc?.light_candidates, 'light'));
  const chamberOptions = $derived(klipperPickOptions(kc?.chamber_candidates, 'chamber'));
  let saving = $state(false);
  let err = $state(null);
  let confirmDelete = $state(false);
  let deleting = $state(false);

  /** Why the farm could not use this address, port or key; '' when it can, or nobody can say before it is saved. */
  async function tryFirst(changes) {
    if (!reachesAnew(changes) || !shouldProbe(fields.kind)) return '';
    let p;
    try {
      p = await api.engine('/api/v1/printers/probe', { method: 'POST', body: JSON.stringify({
        ip_address: changes.ip_address || printer.ip_address, connection_type: fields.kind,
        port: changes.moonraker_port || printer.moonraker_port, api_key: changes.moonraker_api_key
      }) });
    } catch { return ''; }
    if (p?.ok === false) return `${p.label} doesn't answer at this address on port ${p.port}. Check that the printer is on and the address is right.`;
    // Without a new key the saved one was not tried, so only a new one can be wrong here.
    return p?.key_ok === false && changes.moonraker_api_key ? keyProblem(fields.kind, true) : '';
  }

  async function save(anyway = false) {
    const changes = printer ? connectionChanges(printer, conn) : null;
    err = printer ? connectionProblem(printer, conn) || null : null;
    if (err) return;
    saving = true; refused = '';
    try {
      if (!anyway && (refused = await tryFirst(changes))) return;
      const body = {
        ...(changes || {}),
        chamber_heater: cfg.chamberHeater,
        show_filament_panel: cfg.showFilamentPanel,
        show_bed_ejection: cfg.showBedEjection,
        notes: cfg.notes.trim() || null
      };
      // Only sent when the user changed a pick: saving reconnects the printer
      // so the new light / sensor is subscribed.
      const overrides = { light: cfg.light || null, chamber: cfg.chamber || null };
      const before = { light: klipperOverrides?.light || null, chamber: klipperOverrides?.chamber || null };
      if (isKlipper && (overrides.light !== before.light || overrides.chamber !== before.chamber)) {
        body.klipper_overrides = overrides;
      }
      await api.updatePrinter(printerId, body);
      // The hub knows printers by name: it looks at the farm again now rather than at its next round.
      if (changes?.name) fetch('/api/farm/sync', { method: 'POST' }).catch(() => {});
      const { access_code, moonraker_api_key, ...shown } = changes || {};
      onsave?.({
        ...shown, reconnects: reachesAnew(changes) || !!changes?.model,
        notes: body.notes,
        chamber_heater: cfg.chamberHeater, show_filament_panel: cfg.showFilamentPanel, show_bed_ejection: cfg.showBedEjection,
        ...(body.klipper_overrides ? { klipper_overrides: body.klipper_overrides } : {})
      });
      onclose?.();
    } catch (e) {
      err = e?.message || 'could not save settings';
    } finally { saving = false; }
  }

  async function doDelete() {
    deleting = true; err = null;
    try {
      await removePrinter(api, printerId);
      ondelete?.();          // parent navigates away
    } catch (e) {
      err = removeErrorText(e);
      deleting = false;
    }
  }
</script>

<div class="overlay" role="presentation" onclick={() => onclose?.()}>
  <div class="modal card" role="dialog" aria-modal="true" aria-label="Printer settings" tabindex="-1"
       onclick={(e) => e.stopPropagation()}>
    <div class="mhead">
      <div>
        <h3>Printer settings</h3>
        <span class="muted tiny">{name}</span>
      </div>
      <button class="btn btn-ghost btn-sm" onclick={() => onclose?.()} aria-label="Close"><Icon name="x" size={16} /></button>
    </div>

    <div class="mbody">
      {#if printer}
      <section data-testid="printer-connection" oninput={() => { err = null; refused = ''; }}>
        <h4>Name and connection</h4>
        <label class="pick" for="pc-name"><span>Name</span><input id="pc-name" class="input" maxlength="100" bind:value={conn.name} /></label>
        <label class="pick" for="pc-ip"><span>IP address or host name</span><input id="pc-ip" class="input" maxlength="253" autocomplete="off" bind:value={conn.ip_address} /></label>
        {#if fields.port}<label class="pick" for="pc-port"><span>Port</span><input id="pc-port" class="input" inputmode="numeric" bind:value={conn.port} /></label>{/if}
        {#if fields.secret}
          <label class="pick" for="pc-secret">
            <span>{fields.secret.label}</span>
            <input id="pc-secret" class="input" maxlength={fields.kind === 'bambu' ? 20 : 255} autocomplete="off" placeholder="Leave empty to keep the saved one" bind:value={conn.secret} />
            {#if KEY_HELP[fields.kind]}<span class="muted tiny block">{KEY_HELP[fields.kind]}</span>{/if}
          </label>
        {/if}
        <label class="pick" for="pc-model">
          <span>Model</span><input id="pc-model" class="input" maxlength="50" autocomplete="off" bind:value={conn.model} />
          {#if fields.kind === 'bambu'}<span class="muted tiny block">Such as X1C, P1S, H2D or A1 Mini. Its camera, chamber and nozzle controls go by this.</span>{/if}
        </label>
      </section>
      {/if}

      <section>
        <h4>Note</h4>
        <label class="sr-only" for="pnote">Note about this printer</label>
        <textarea id="pnote" class="input" rows="2" maxlength="2000" placeholder="What the next person should know, such as a spare nozzle or a plate that lifts" bind:value={cfg.notes}></textarea>
      </section>

      <PrinterHardware {printerId} />

      {#if isKlipper}
        <section data-testid="klipper-picks">
          <h4>Light and chamber sensor</h4>
          {#if !kc}
            <p class="muted tiny">Connect the printer to list the lights and sensors its Klipper config defines.</p>
          {:else}
            <label class="pick" for="kl-light">
              <span>Light</span>
              <PresetSelect id="kl-light" options={lightOptions} bind:value={cfg.light} searchable={false} />
              <span class="muted tiny block">
                {#if kc.light_needs_choice}
                  This printer's config has {kc.light_candidates.length} lights, so pick the one the Light button switches.
                {:else if !kc.light_candidates.length}
                  No light found in this printer's config (an [led], [neopixel], light [output_pin] or LIGHT_ON/OFF macros).
                {:else if kc.light}
                  In use: <span class="mono">{kc.light_label}</span>{kc.light_source === 'auto' ? ', found in its config' : ''}.
                {/if}
              </span>
            </label>
            <label class="pick" for="kl-chamber">
              <span>Chamber temperature</span>
              <PresetSelect id="kl-chamber" options={chamberOptions} bind:value={cfg.chamber} searchable={false} />
              <span class="muted tiny block">
                {#if kc.chamber_needs_choice}
                  This printer's config has {kc.chamber_candidates.length} enclosure sensors, so pick the one to show.
                {:else if !kc.chamber_candidates.length}
                  No chamber, cavity or enclosure sensor found in this printer's config.
                {:else if kc.chamber}
                  In use: <span class="mono">{kc.chamber}</span>.
                {/if}
              </span>
            </label>
          {/if}
        </section>
      {/if}

      {#if !isKlipper}
      <section>
        <h4>Hardware</h4>
        <label class="opt">
          <input type="checkbox" bind:checked={cfg.chamberHeater} />
          <span>
            Chamber heater
            <span class="muted tiny block">
              Turn on if this printer has a controllable chamber heater. A chamber
              temperature control appears below Bed on the Temperatures panel.
            </span>
          </span>
        </label>
      </section>
      {/if}

      <section>
        <h4>Panels</h4>
        <label class="opt">
          <input type="checkbox" bind:checked={cfg.showFilamentPanel} />
          <span>
            Multi-material unit panel
            <span class="muted tiny block">
              Show the multi-material filament panel (Bambu AMS, Creality CFS, Prusa
              MMU) when a unit is connected. Hidden automatically if none is detected.
            </span>
          </span>
        </label>
        {#if canEject}
        <label class="opt">
          <input type="checkbox" bind:checked={cfg.showBedEjection} />
          <span>
            Bed ejection &amp; continuous printing
            <span class="muted tiny block">
              Show the automatic bed-clearing / continuous-printing panel. Off by
              default, enable only for printers with a bed-ejection setup.
            </span>
          </span>
        </label>
        {/if}
      </section>

      <AutoClear {printerId} onchange={onalerts} />

      <section class="danger">
        <h4>Danger zone</h4>
        {#if !confirmDelete}
          <button class="btn btn-ghost btn-sm del" onclick={() => (confirmDelete = true)} disabled={deleting}>
            Remove printer from the farm
          </button>
          <span class="muted tiny block">{REMOVE_EXPLAINER}</span>
        {:else}
          <p class="cq">{removeQuestion(name)}</p>
          <div class="drow">
            <button class="btn btn-ghost btn-sm" onclick={() => (confirmDelete = false)} disabled={deleting}>Cancel</button>
            <button class="btn btn-danger btn-sm" onclick={doDelete} disabled={deleting}>
              {deleting ? 'Removing' : 'Remove printer'}
            </button>
          </div>
        {/if}
      </section>

    </div>

    <!-- Beside the buttons, so it is seen wherever the window is scrolled to. -->
    {#if err}<p class="err msg" role="alert">{err}</p>{/if}
    {#if refused}
      <div class="msg" role="alert" data-testid="connection-refused"><p class="err">{refused}</p>
        <button class="btn btn-ghost btn-sm" onclick={() => save(true)} disabled={saving}>Save anyway</button></div>
    {/if}
    <div class="mfoot">
      <button class="btn btn-ghost btn-sm" onclick={() => onclose?.()} disabled={saving || deleting}>Cancel</button>
      <button class="btn btn-primary btn-sm" onclick={() => save()} disabled={saving || deleting}>{saving ? 'Saving' : 'Save'}</button>
    </div>
  </div>
</div>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose?.(); }} />

<style>
  .overlay { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center;
    background: rgba(0,0,0,0.55); backdrop-filter: blur(3px); padding: 1rem; }
  /* Scrolls inside the window, so the remove section at the bottom is never cut off on a short screen. */
  .modal { width: 100%; max-width: 440px; padding: 0; overflow: hidden; display: flex; flex-direction: column; max-height: calc(100vh - 2rem); }
  .mhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;
    padding: 1rem 1.2rem; border-bottom: 1px solid var(--ophq-border-soft); }
  .mhead h3 { margin: 0 0 0.15rem; font-size: 1.05rem; }
  .mbody { padding: 1.1rem 1.2rem; display: flex; flex-direction: column; gap: 1.1rem; overflow-y: auto; min-height: 0; }
  .mbody section h4 { margin: 0 0 0.7rem; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ophq-muted); }
  .opt { display: flex; align-items: flex-start; gap: 0.6rem; font-size: 0.92rem; color: var(--ophq-text); cursor: pointer; }
  .opt input { width: auto; margin-top: 0.2rem; accent-color: var(--ophq-primary); }
  .pick { display: grid; gap: 0.35rem; font-size: 0.92rem; color: var(--ophq-text); margin-bottom: 0.8rem; }
  .block { display: block; margin-top: 0.2rem; line-height: 1.45; }
  .tiny { font-size: 0.78rem; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0; }
  .msg { padding: 0.7rem 1.2rem; border-top: 1px solid var(--ophq-border-soft); display: grid; gap: 0.5rem; justify-items: start; }
  section.danger { border-top: 1px solid var(--ophq-border-soft); padding-top: 0.9rem; }
  section.danger h4 { color: var(--ophq-danger); }
  .del { color: var(--ophq-danger); border-color: rgba(230,103,103,0.35); }
  .del:hover { border-color: var(--ophq-danger); }
  .cq { font-size: 0.88rem; margin: 0 0 0.7rem; }
  .drow { display: flex; gap: 0.6rem; }
  .mfoot { display: flex; justify-content: flex-end; gap: 0.6rem; padding: 0.9rem 1.2rem;
    border-top: 1px solid var(--ophq-border-soft); background: var(--ophq-bg-2); }
</style>
