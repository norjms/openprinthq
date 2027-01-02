<script>
  // OpenPrintHQ Farm, per-printer detail & control.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  //
  // One shell for every printer type: camera, printing progress, the control
  // cluster, then filament. A machine that can't do something doesn't render a
  // greyed-out version of it, the section is simply absent, decided by the
  // availability sets below rather than by probing the engine.
  //
  // Every section is arrangeable (see #lib/printerSections).
  import { onMount } from 'svelte';
  import { base as basePath } from '#lib/base.js';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { get } from 'svelte/store';
  import { api } from '#lib/api.js';
  import { inThisPrint } from '#lib/autoClear.js';
  import { clearAlarms, printerAlarms } from '#lib/printerErrors.js';
  import { againSteps, watchPaused } from '#lib/paused.svelte.js';
  import ClearAlertsDialog from '#lib/components/ClearAlertsDialog.svelte';
  import PrinterStatus from '#lib/components/PrinterStatus.svelte';
  import { clearPlate as markClear } from '#lib/plateChecks.js';

  import CameraImg from '#lib/components/CameraImg.svelte';
  import PrinterCameraPanel from '#lib/components/PrinterCameraPanel.svelte';
  import PrinterCameras from '#lib/components/PrinterCameras.svelte';
  import PrinterProgressPanel from '#lib/components/PrinterProgressPanel.svelte';
  import PrinterControlPanel from '#lib/components/PrinterControlPanel.svelte';
  import PrinterFilamentPanel from '#lib/components/PrinterFilamentPanel.svelte';
  import PowerPanel from '#lib/components/PowerPanel.svelte';
  import MaintenancePanel from '#lib/components/MaintenancePanel.svelte';
  import KlipperTuning from '#lib/components/KlipperTuning.svelte';
  import GcodeConsole from '#lib/components/GcodeConsole.svelte';
  import KlipperConsole from '#lib/components/KlipperConsole.svelte';
  import EjectPanel from '#lib/components/EjectPanel.svelte';
  import PlateCheckPanel from '#lib/components/PlateCheckPanel.svelte';
  import PrinterSettingsModal from '#lib/components/PrinterSettingsModal.svelte';
  import RemovePrinterDialog from '#lib/components/RemovePrinterDialog.svelte';
  import { bambuIgnoresControl, UNSIGNED_CONTROL_NOTE } from '#lib/bambuControl.js';
  import { canRemovePrinters, canChangePrinters } from '#lib/removePrinter.js';
  import { can } from '#lib/rights.js';
  import Locked from '#lib/components/Locked.svelte';
  import LocatePrinter from '#lib/components/LocatePrinter.svelte';
  // OpenPrintHQ Link gives printers at other sites an address in 198.18.0.0/15 (benchmarking, never a home network).
  const viaLink = (ip) => /^198\.1[89]\./.test(String(ip ?? ''));
  import PageTitle from '#lib/components/PageTitle.svelte';
  import SectionFrame from '#lib/components/SectionFrame.svelte';
  import PrinterLayoutBar from '#lib/components/PrinterLayoutBar.svelte';
  import CameraStream from '#lib/components/CameraStream.svelte';
  import { printerCameras } from '#lib/printerCameras.svelte.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { liveFeed } from '#lib/stores/feed.js';
  import { setCrumb } from '#lib/stores/crumb.js';

  import { printerLabel, printerImage, printerTitle } from '#lib/models.js';
  import { forgetSeen, markSeen, recentlyOnline } from '#lib/online.js';
  import { appearance, saveAppearance as persistAppearance } from '#lib/stores/appearance.js';
  import {
    orderedSections, resolveLayout, hasOverride, layoutFromDraft, mergeLayout
  } from '#lib/printerSections.js';

  const id = $derived(page.params.id);

  let loading = $state(true);
  let error = $state(null);       // 'not-found' | 'no-instance' | string
  let st = $state(null);
  let meta = $state(null);
  // What a button could not do. Kept apart from `error`, which the status read every 3 s clears.
  let notice = $state('');
  let acting = $state(null);
  let timer = null;
  let klipperHomed = $state(null);

  // ---- the fleet, for the printer switcher ---------------------------------
  let fleet = $state([]);
  onMount(() => {
    api.printers().then((d) => { fleet = (Array.isArray(d) ? d : (d?.printers || d?.items || [])).map((p) => ({ id: p.id, name: p.name || `Printer ${p.id}` })); }).catch(() => {});
    liveFeed.set(true);
    return () => liveFeed.set(false);
  });
  const fleetIdx = $derived(fleet.findIndex((p) => String(p.id) === String(id)));
  function stepPrinter(dir) {
    if (!fleet.length) return;
    const i = ((fleetIdx < 0 ? 0 : fleetIdx) + dir + fleet.length) % fleet.length;
    goto(`${basePath}/app/printers/${fleet[i].id}`);
  }
  $effect(() => { setCrumb(st?.name || meta?.name || ''); });

  // ---- live camera --------------------------------------------------------
  let camTick = $state(0);
  let camTimer;
  // The one camera list says whether there is a camera at all; without one there is no feed and nothing is asked
  // for. A camera that is not answering keeps its feed, which goes on trying and says so.
  const cams = $derived(printerCameras(id));
  let camFailing = $state(false);
  function openCamera() {
    window.open(`${basePath}/app/printers/${id}/camera`, '_blank');
  }

  // ---- per-printer settings ----------------------------------------------
  let settingsOpen = $state(false);

  // ---- remove this printer from the farm (asks first, naming it) ----------
  let removeOpen = $state(false);
  let me = $state(null);
  onMount(() => { api.me().then((m) => { me = m; }).catch(() => {}); });
  const showFilamentPanel = $derived(meta?.show_filament_panel !== false);
  // PrusaLink takes files, not G-code lines, so nothing could push a part off there.
  const canEject = $derived(!/^prusa/i.test(meta?.connection_type || ''));
  const showBedEjection = $derived(!!meta?.show_bed_ejection && canEject);

  // ---- offline relocate ---------------------------------------------------
  const isOffline = $derived(!!st && !online);
  const printerForLocate = $derived(
    meta ? {
      id: meta.id ?? Number(id), name: meta.name || 'Printer',
      ip_address: meta.ip_address, serial_number: meta.serial_number,
      mac_address: meta.mac_address, connection_type: meta.connection_type
    } : null
  );
  function afterRelink() {
    api.printer(id).then((m) => (meta = m)).catch(() => {});
    loadStatus(false);
  }

  let refusedAt;                  // not state: the effect that loads a printer must not follow it
  async function loadStatus(initial = false) {
    if (initial) { loading = true; error = null; }
    try {
      st = await api.printerStatus(id);
      // A signed command's answer comes ten seconds or more after the button: said here when it is a no.
      const at = st.late_refusal?.at;
      if (!initial && at && at !== refusedAt) notice = `The printer did not do it: ${st.late_refusal.reason}`;
      refusedAt = at;
      // Feed the online-hysteresis cache on every poll. The deleted
      // BambuDashboard was the only thing on this page that did this; without it
      // the grace window expires after 90s and a single MQTT blip makes the page
      // declare the printer offline and pop the relocate banner.
      markSeen(id, st?.connected);
      error = null;
    } catch (e) {
      if (e.status === 404) error = 'not-found';
      else if (e.status === 409) error = 'no-instance';
      else error = e.message || 'engine unreachable';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    // Status is cheap and wants to feel live. The camera snapshot is a full
    // JPEG relayed through the control-plane, so it refreshes far
    // more slowly, WebRTC is what "live" is for; this fallback only needs to
    // look current. Polling pauses while arranging so sections don't shuffle
    // out from under the cursor.
    timer = setInterval(() => {
      if (acting || editing) return;
      loadStatus(false);
    }, 3000);
    camTimer = setInterval(() => {
      if (acting) return;
      camTick++;
      if (cams.has !== true) cams.load();   // a camera added elsewhere shows up on its own
    }, 60000);
    return () => { clearInterval(timer); clearInterval(camTimer); };
  });

  // The route component is reused across client-side nav between printers, so
  // onMount alone wouldn't refresh.
  $effect(() => {
    const _id = id;
    camFailing = false; camTick = 0; notice = '';
    api.printer(_id).then((m) => (meta = m)).catch(() => {});
    loadStatus(true);
  });

  // ---- state helpers ------------------------------------------------------
  // `connected` flaps for a second or two whenever the printer's MQTT session
  // reconnects, even though it never went anywhere. Everything user-visible reads
  // this smoothed value instead; only genuinely-absent-for-90s counts as offline.
  const online = $derived(!!st?.connected || (!!st && recentlyOnline(id)));
  // A stale 'offline' from the engine during a blip must not leak through either.
  const stateStr = $derived.by(() => {
    const raw = (st?.state || '').toString();
    if (raw && !/offline/i.test(raw)) return raw;
    return online ? 'idle' : 'offline';
  });
  const isPrinting = $derived(/run|print/i.test(stateStr));
  const isPaused = $derived(/pause/i.test(stateStr));
  const isKlipper = $derived((meta?.connection_type || '').toLowerCase() === 'klipper');
  const isBambu = $derived((meta?.connection_type || 'bambu').toLowerCase() === 'bambu');

  const brandLabel = $derived(printerLabel(meta?.connection_type, meta?.model));
  async function toggleLight() {
    acting = 'light';
    try { await api.chamberLight(id, !st?.chamber_light); await loadStatus(false); }
    catch (e) { notice = e.message || 'The light could not be switched.'; }
    finally { acting = null; }
  }

  // ---- what the printer reports as wrong, in words ------------------------
  // Every kind of printer, from the farm's alarm feed (#lib/printerErrors.js).
  let alarms = $state({});
  // Alerts this printer clears by itself: what it did in this print is said in the progress panel.
  let cleared = $state([]);
  async function loadAlarms() {
    const mine = id;
    alarms = await printerAlarms(basePath);
    const d = await api.autoClear(mine).catch(() => null);
    if (mine === id) cleared = d?.recent || [];
  }
  onMount(() => {
    loadAlarms();
    const t = setInterval(loadAlarms, 15000);
    return () => clearInterval(t);
  });
  const alerts = $derived(alarms[id] || []);

  // A paused print keeps saying why, and goes on with the step the printer has for its error.
  const pause = watchPaused(() => ({ name: st?.name || meta?.name, live: st, alerts }));
  const refreshed = async () => { await api.printerAction(id, 'refresh-status').catch(() => {}); await loadStatus(false); await loadAlarms(); };
  const again = $derived(againSteps(st?.name || meta?.name, pause.info, refreshed));
  let askClear = $state(false);
  const clearOrAsk = () => (/pause/i.test(st?.state || '') ? (askClear = true) : clearHms());
  async function resume() {
    if (!again.length) return control('print/resume', 'resume');
    acting = 'resume';
    try { await again[0].run(false); } catch (e) { notice = e.message || 'The print did not go on.'; } finally { acting = null; }
  }

  let clearingHms = $state(false);
  async function clearHms() {
    clearingHms = true;
    try {
      await clearAlarms(api, id, alerts, isBambu);
      await api.printerAction(id, 'refresh-status').catch(() => {});
      await loadStatus(false);
      await loadAlarms();
    } catch (e) {
      notice = e.message || 'The alerts could not be cleared.';
    } finally { clearingHms = false; }
  }

  // ---- what this printer actually has -------------------------------------
  const hasFilamentUnit = $derived.by(() => {
    if ((st?.ams || []).length > 0) return true;
    const vt = Array.isArray(st?.vt_tray) ? st.vt_tray : (st?.vt_tray ? [st.vt_tray] : []);
    return vt.some((t) => t?.tray_type);
  });
  const hasNozzleInfo = $derived((st?.nozzle_rack || []).length > 0 || (st?.nozzles || []).length > 0);

  // ---- actions ------------------------------------------------------------
  async function control(action, label) {
    acting = label; notice = '';
    try {
      await api.printerAction(id, action);
      await api.printerAction(id, 'refresh-status').catch(() => {});
      await loadStatus(false);
    } catch (e) {
      notice = e.message || `The printer did not ${label}.`;
    } finally { acting = null; }
  }
  // By the real connection, not the smoothed one: after Disconnect the page called it online for 90 more seconds.
  const linked = $derived(!!st?.connected);
  async function toggleConnection() {
    acting = 'connection'; notice = '';
    try {
      if (linked) { await api.printerAction(id, 'disconnect'); forgetSeen(id); }
      else {
        await api.printerAction(id, 'connect');
        for (let i = 0; i < 8 && !st?.connected; i++) { await new Promise((r) => setTimeout(r, 1000)); await loadStatus(false); }
        if (!st?.connected) notice = 'The printer still doesn\'t answer. Its address and access code are under Settings.';
      }
      await loadStatus(false);
    } catch (e) { notice = e.message || 'The connection could not be changed.'; }
    finally { acting = null; }
  }
  async function clearPlate() {
    acting = 'clear';
    try { await markClear(st?.name, () => api.clearPlate(id)); await loadStatus(false); }
    catch (e) { notice = e.message || 'The plate could not be marked as clear.'; }
    finally { acting = null; }
  }

  // Emergency stop, immediate, NO confirmation (the regular Stop is gated).
  // Klipper gets a true firmware halt; others get an immediate print-stop.
  const nothingToStop = $derived(!isKlipper && !isPrinting && !isPaused);
  async function emergencyStop() {
    if (acting || nothingToStop) return;
    acting = 'estop';
    try {
      if (isKlipper) await api.klipperEmergencyStop(id);
      else await api.printerAction(id, 'print/stop');
      await api.printerAction(id, 'refresh-status').catch(() => {});
      await loadStatus(false);
    } catch (e) { notice = e.message || 'The emergency stop did not get through. Use the power switch.'; }
    finally { acting = null; }
  }

  // ---- arrangeable sections ----------------------------------------------
  let editing = $state(false);
  let layoutScope = $state('global');
  let layoutSaving = $state(false);
  let layoutMsg = $state(null);
  let draftPage = $state(null);

  const variant = $derived(isBambu ? 'bambu' : 'classic');
  const savedLayout = $derived(resolveLayout($appearance?.printerSections, id));
  const printerHasOverride = $derived(hasOverride($appearance?.printerSections, id));

  // `live: false` is what arranging uses, so a section can be positioned before
  // it first appears (printer offline, AMS unplugged, camera not reachable yet).
  // `live: true` is what renders.
  function availableKeys(live) {
    const a = new Set(['header', 'progress', 'control', 'power', 'maintenance']);
    if (!live || alerts.length) a.add('alerts');
    // Always: even with no feed of its own, a printer's camera list is where a
    // camera is added (a chamber camera, or any camera for a printer without one).
    a.add('camera');
    if (isBambu && showFilamentPanel && (!live || hasFilamentUnit || hasNozzleInfo)) a.add('filament');
    if (isKlipper) { if ($can.control) a.add('klipper-tuning'); a.add('console'); }
    // Panels that only send commands are no use to someone who watches.
    if (showBedEjection && $can.control) a.add('eject');
    if ($can.owner && meta && 'plate_check_ignore' in meta) a.add('plate-check');
    if (!isKlipper && $can.control && meta?.controls?.gcode !== false) a.add('gcode');
    return a;
  }
  const potentialKeys = $derived(availableKeys(false));
  const liveKeys = $derived(availableKeys(true));

  const pageKeys = $derived(new Set(pageList.map((s) => s.key)));
  const showFeed = $derived(pageKeys.has('camera') && cams.show && online);

  const pageList = $derived.by(() => {
    const base = editing
      ? (draftPage || [])
      : orderedSections(savedLayout.layout, { variant, scope: 'page', available: liveKeys })
          .filter((s) => !s.hidden);
    return base.map((s, i, arr) => ({
      ...s,
      unavailable: editing && !liveKeys.has(s.key),
      first: i === 0,
      last: i === arr.length - 1
    }));
  });

  function seedDraft(layout) {
    draftPage = orderedSections(layout, { variant, scope: 'page', available: potentialKeys });
  }
  function startEditing() {
    seedDraft(savedLayout.layout);
    layoutScope = savedLayout.scope;
    layoutMsg = null;
    editing = true;
  }
  function cancelEditing() { editing = false; draftPage = null; layoutMsg = null; }
  function resetDraft() { seedDraft({ order: [], hidden: [] }); layoutMsg = null; }

  function moveIn(list, key, dir) {
    const i = list.findIndex((s) => s.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return list;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  }
  const movePage = (key, dir) => (draftPage = moveIn(draftPage || [], key, dir));
  const togglePage = (key) =>
    (draftPage = (draftPage || []).map((s) =>
      s.key === key && !s.def?.lockHide ? { ...s, hidden: !s.hidden } : s));

  async function saveLayout() {
    layoutSaving = true; layoutMsg = null;
    try {
      const cfg = get(appearance);
      const ps = { ...(cfg.printerSections || {}) };
      const byPrinter = { ...(ps.byPrinter || {}) };
      // Merge onto the layout we started from so keys that weren't on screen
      // survive (a section only another printer type shows, say).
      const merged = mergeLayout(savedLayout.layout, layoutFromDraft(draftPage || []));
      if (layoutScope === 'printer') {
        byPrinter[String(id)] = merged;
      } else {
        // Saving as the default also drops this printer's override, otherwise
        // the new default would appear to do nothing on the page you set it from.
        delete byPrinter[String(id)];
        ps.order = merged.order;
        ps.hidden = merged.hidden;
      }
      ps.byPrinter = byPrinter;
      await persistAppearance({ ...cfg, printerSections: ps });
      editing = false; draftPage = null;
      layoutMsg = { ok: true, text: layoutScope === 'printer'
        ? 'Layout saved for this printer.'
        : 'Layout saved as your default for every printer.' };
    } catch (e) {
      layoutMsg = { ok: false, text: e?.message || 'Could not save the layout.' };
    } finally { layoutSaving = false; }
  }
</script>

<PageTitle page={st?.name || meta?.name || 'Printer'} />

{#snippet sectionBody(s)}
  {#if s.key === 'header'}
    <div class="phead card">
      <div class="pid">
        {#if printerImage(meta?.connection_type, meta?.model)}
          <div class="pthumb">
            <img src={printerImage(meta?.connection_type, meta?.model)} alt="{brandLabel || 'printer'}" />
          </div>
        {/if}
        <div class="pnames">
          <b>{st?.name || meta?.name || 'Printer'}</b>
          <div class="pmeta">
            {#if brandLabel}<span>{brandLabel}</span>{/if}
            <span>#{id}</span>
            {#if st?.firmware_version}<span>Firmware {st.firmware_version}</span>{/if}
            {#if st?.wifi_signal != null}<span>Wi-Fi {st.wifi_signal} dBm</span>{/if}
          </div>
        </div>
      </div>
    </div>
  {:else if s.key === 'alerts'}
    <!-- Alerts show as banners above the view; in arranging they hold their place. -->
    <div class="card card-pad muted">Printer alerts appear above the printer view when the printer reports a fault.</div>
  {:else if s.key === 'camera'}
    <div class="card card-pad camrow">
      <span class="ah-muted">The live view fills the page behind these panels.</span>
      <PrinterCameraPanel printerId={id} printerName={meta?.name || 'printer'} status={st}
                          connected={online} isBambu={isBambu} tick={camTick} bare
                          onopen={openCamera} />
    </div>
    <PrinterCameras printerId={id} printerName={meta?.name || ''} />
  {:else if s.key === 'progress'}
    <PrinterProgressPanel printerId={id} status={st} isBambu={isBambu} acting={acting} online={online}
                          onpause={() => control('print/pause', 'pause')}
                          onresume={resume} cleared={inThisPrint(cleared, st?.subtask_name)} why={pause.info?.why} goOn={again[0]?.label}
                          onstop={() => control('print/stop', 'stop')}
                          onclearplate={clearPlate}
                          refresh={() => loadStatus(false)} />
  {:else if s.key === 'control'}
    <Locked needs="control">
      <PrinterControlPanel printerId={id} status={st} meta={meta} printing={isPrinting || isPaused}
                           isBambu={isBambu} isKlipper={isKlipper}
                           homedAxes={klipperHomed} online={online} refresh={() => loadStatus(false)} />
    </Locked>
  {:else if s.key === 'filament'}
    <PrinterFilamentPanel printerId={id} status={st} isBambu={isBambu}
                          refresh={() => loadStatus(false)} />
  {:else if s.key === 'console'}
    <KlipperConsole printerId={id} connected={online} printing={isPrinting} controls={st?.klipper_controls || null}
                    onhomed={(h) => (klipperHomed = h)} />
  {:else if s.key === 'power'}
    <PowerPanel printerId={id} />
  {:else if s.key === 'maintenance'}
    <MaintenancePanel printerId={id} />
  {:else if s.key === 'klipper-tuning'}
    <KlipperTuning printerId={id} connected={online} printing={isPrinting || isPaused} controls={st?.klipper_controls || null} />
  {:else if s.key === 'eject'}
    <EjectPanel printerId={id} connected={online} kind={meta?.connection_type} status={st} />
  {:else if s.key === 'plate-check'}
    <PlateCheckPanel printer={meta} />
  {:else if s.key === 'gcode'}
    <GcodeConsole printerId={id} kind={meta?.connection_type} printing={isPrinting} connected={online} />
  {/if}
{/snippet}

{#snippet pageSection(s)}
  <SectionFrame def={s.def} hidden={s.hidden} unavailable={s.unavailable} {editing}
                first={s.first} last={s.last}
                onmove={(d) => movePage(s.key, d)} ontoggle={() => togglePage(s.key)}>
    {@render sectionBody(s)}
  </SectionFrame>
{/snippet}

<!-- The live view: the camera fills the page behind the glass panels. -->
<div class="feed-bg" aria-hidden="true">
  {#if showFeed}
    <!-- The camera picked in the bar (or the first one): the same list as the Cameras panel. -->
    {#key cams.current?.stream_name}
      <CameraStream printerId={id} camera={cams.current} tick={camTick} mode="fill" alt=""
                    onerror={() => (camFailing = true)} onframe={() => (camFailing = false)} />
    {/key}
  {:else if pageKeys.has('camera') && cams.has === null && online}
    <CameraImg printerId={id} hold mode="fill" alt="" />
  {/if}
  <div class="feed-shade"></div>
</div>

{#if loading}
  <div class="card card-pad muted">Connecting to your printer</div>
{:else if error === 'not-found'}
  <div class="card card-pad">
    <h3>Printer not found</h3>
    <p class="muted">This printer may have been removed. <a href="{basePath}/app/printers">Back to printers</a>.</p>
  </div>
{:else if error === 'no-instance'}
  <div class="card card-pad">
    <h3>No instance yet</h3>
    <p class="muted">Provision your instance from the <a href="{basePath}/app">overview</a> first.</p>
  </div>
{:else}
  {#if alerts.length && !editing}
    <div class="alerts" role="alert">
      {#each alerts as a (a.id)}
        <div class="ah-banner {a.severity === 'warning' ? '' : 'ah-banner--bad'}" data-testid="printer-error">
          <Icon name="alert" size={18} />
          <span class="atext">
            <b>{a.title}</b>
            {#if a.more}<span class="amore">{a.more}</span>{/if}
            {#if a.code}<span class="acode">Code {a.code}</span>{/if}
          </span>
          {#if a.id != null}<button data-needs="control" class="btn btn-sm" onclick={clearOrAsk} disabled={clearingHms}>{clearingHms ? 'Clearing' : 'Clear alerts'}</button>{/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if isOffline && printerForLocate && viaLink(printerForLocate.ip_address)}
    <!-- A printer at another site, reached through OpenPrintHQ Link (198.18.0.0/15): its address there is Link's to
         keep, so there is nothing to scan for here. -->
    <div class="offline-locate ah-banner" data-testid="offline-link">
      <Icon name="alert" size={18} />
      <div class="ol-body">
        <div class="ol-head"><b>{printerForLocate.name} is offline</b></div>
        <span class="muted tiny">It is reached through OpenPrintHQ Link. Check the printer is on, and that OpenPrintHQ Link is running at its site; the installer's Printers page says whether the site is connected.</span>
      </div>
    </div>
  {:else if isOffline && printerForLocate}
    <div class="offline-locate ah-banner">
      <Icon name="alert" size={18} />
      <div class="ol-body">
        <div class="ol-head"><b>{printerForLocate.name} is offline</b><span class="muted tiny">{$can.control ? 'Checking the network in case its address changed' : 'Someone who controls printers can look for it on the network.'}</span></div>
        {#if $can.control}<LocatePrinter printer={printerForLocate} auto={true} onrelinked={afterRelink} />{/if}
      </div>
    </div>
  {/if}
  {#if error}<div class="ah-banner ah-banner--bad" role="alert">{error}</div>{/if}
  {#if notice}<div class="ah-banner ah-banner--bad" role="alert" data-testid="action-error"><span class="atext">{notice}</span><button class="btn btn-sm" onclick={() => (notice = '')}>Dismiss</button></div>{/if}
  <!-- At the top: Pause and Stop are not on the Control panel, and this printer ignores them too. -->
  {#if online && bambuIgnoresControl(st, isBambu)}<div class="ah-banner" data-testid="developer-mode"><Icon name="alert" size={18} /><span class="atext">{UNSIGNED_CONTROL_NOTE}</span></div>{/if}
  {#if meta?.out_of_service}<div class="ah-banner" data-testid="out-of-service"><Icon name="wrench" size={18} /><span class="atext"><b>Out of service</b><span class="amore">{meta.out_of_service_reason ? `${meta.out_of_service_reason}. ` : ''}It gets no new jobs until someone presses Back in service on the hub's Farm page.</span></span></div>{/if}

  {#if askClear}
    <ClearAlertsDialog name={st?.name || meta?.name} why={pause.info?.why} onclose={() => (askClear = false)}
      act={{ again, resume: () => control('print/resume', 'resume'), clearAlerts: clearHms }} />
  {/if}

  <div class="pv-head">
    <div class="pv-title">
      <h1>{printerTitle(meta?.connection_type, meta?.model, st?.name || meta?.name)}</h1>
      <PrinterStatus {id} name={st?.name || meta?.name || 'Printer'} live={st} alerts={alerts} link={false}
        onchange={async () => { await loadStatus(false); await loadAlarms(); }} />
    </div>
    <div class="toolbar ah-glass" role="toolbar" aria-label="Printer actions">
      {#if isBambu || st?.chamber_light != null}
        <button data-needs="control" class="tb" class:on={!!st?.chamber_light} onclick={toggleLight} disabled={!online || !!acting}
                data-tip={online ? null : 'The printer is offline'} data-tip-pos="below" aria-pressed={!!st?.chamber_light}><Icon name="light" size={16} />Light</button>
      {/if}
      {#if cams.has !== false}
        <button class="tb" onclick={openCamera}><Icon name="external" size={16} />Camera tab</button>
      {/if}
      {#if !editing}
        <button data-needs="owner" class="tb" onclick={startEditing}><Icon name="grid" size={16} />Arrange</button>
      {/if}
      {#if canChangePrinters(me)}
        <button class="tb" onclick={() => (settingsOpen = true)}><Icon name="cog" size={16} />Settings</button>
      {/if}
      {#if canRemovePrinters(me)}
        <button class="tb rm" onclick={() => (removeOpen = true)} data-testid="remove-printer"><Icon name="trash" size={16} />Remove printer</button>
      {/if}
      <button data-needs="control" class="tb" onclick={toggleConnection} disabled={!!acting}>
        <Icon name="plug" size={16} />{acting === 'connection' ? (linked ? 'Disconnecting' : 'Connecting') : linked ? 'Disconnect' : 'Connect'}
      </button>
      <button class="tb" onclick={() => control('refresh-status', 'refresh')} disabled={!!acting}
              aria-label="Refresh live status"><Icon name="refresh" size={16} />{acting === 'refresh' ? 'Refreshing' : 'Refresh'}</button>
      <button data-needs="control" class="tb estop" type="button" onclick={emergencyStop}
              disabled={!online || nothingToStop || acting === 'estop'}
              data-tip={!online ? 'The printer is offline' : nothingToStop ? 'Only a running print can be stopped from here. In danger, use the power switch' : isKlipper ? 'Halts the printer at once, without asking. It needs a firmware restart after' : 'Stops the print at once, without asking. In danger, use the power switch'} data-tip-pos="below">
        <Icon name="stop" size={16} />{acting === 'estop' ? 'Stopping' : 'Emergency stop'}
      </button>
    </div>
  </div>

  {#if meta?.notes}<p class="pnote" data-testid="printer-note"><Icon name="file-text" size={16} /><span>{meta.notes}</span></p>{/if}

  <p class="ah-muted" data-lacks="control" data-testid="watch-only">You can watch this printer. Controlling it needs the permission "Print farm: Control"; an owner gives it on the People page.</p>

  <div class="switcher">
    <button class="sw-step" onclick={() => stepPrinter(-1)} disabled={fleet.length < 2} aria-label="Previous printer"><Icon name="back" size={18} /></button>
    <label class="sr-only" for="pv-pick">Switch printer</label>
    <select id="pv-pick" class="input sw-pick" value={String(id)} onchange={(e) => goto(`${basePath}/app/printers/${e.currentTarget.value}`)}>
      {#each fleet as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
      {#if !fleet.length}<option value={String(id)}>{st?.name || meta?.name || 'Printer'}</option>{/if}
    </select>
    <button class="sw-step" onclick={() => stepPrinter(1)} disabled={fleet.length < 2} aria-label="Next printer"><Icon name="arrow" size={18} /></button>
    {#if fleet.length}<span class="ah-muted">{fleetIdx + 1} of {fleet.length} printers</span>{/if}
  </div>

  {#if editing}
    <PrinterLayoutBar scope={layoutScope} printerName={st?.name || meta?.name || 'this printer'}
      hasOverride={printerHasOverride} saving={layoutSaving} msg={layoutMsg}
      onscope={(v) => (layoutScope = v)} onsave={saveLayout}
      oncancel={cancelEditing} onreset={resetDraft} />
    <div class="stack arrange">
      {#each pageList as s (s.key)}
        {@render pageSection(s)}
      {/each}
    </div>
  {:else}
    {#if layoutMsg}<div class="ah-banner {layoutMsg.ok ? 'ah-banner--live' : 'ah-banner--bad'}" role="status">{layoutMsg.text}</div>{/if}
    <div class="pv fill">
      <section class="hero" aria-label="Printer view">
        <div class="hero-top">
          <span class="live-pill">
            {#if cams.has === false}{cams.noneText}{:else if !online}Offline{:else if camFailing}Camera not answering{:else}<span class="dot"></span>Live view{/if}
          </span>
          {#if pageKeys.has('camera') && (cams.has !== false || isBambu)}
            <div class="hero-cam ah-glass">
              <PrinterCameraPanel printerId={id} printerName={meta?.name || 'printer'} status={st}
                                  connected={online} isBambu={isBambu} tick={camTick} bare
                                  onopen={openCamera} />
            </div>
          {/if}
        </div>
        {#if pageKeys.has('progress')}
          <div class="hero-job">{@render sectionBody({ key: 'progress' })}</div>
        {/if}
      </section>
      <div class="wcol" aria-label="Printer panels">
        {#each pageList.filter((s) => !['header', 'alerts', 'camera', 'progress'].includes(s.key)) as s (s.key)}
          {@render pageSection(s)}
        {/each}
        {#if pageKeys.has('camera')}
          <SectionFrame def={{ key: 'cameras', label: 'Cameras' }}><PrinterCameras printerId={id} printerName={meta?.name || ''} /></SectionFrame>
        {/if}
      </div>
    </div>
  {/if}
{/if}

{#if settingsOpen}
  <PrinterSettingsModal
    printerId={id}
    name={st?.name || meta?.name || 'Printer'}
    isKlipper={isKlipper} printer={meta}
    showFilamentPanel={meta?.show_filament_panel !== false}
    showBedEjection={!!meta?.show_bed_ejection} {canEject}
    klipperControls={st?.klipper_controls || null}
    klipperOverrides={meta?.klipper_overrides || null}
    notes={meta?.notes || ''}
    onclose={() => (settingsOpen = false)}
    onalerts={loadAlarms}
    onsave={({ reconnects, ...cfg }) => {
      meta = { ...meta, ...cfg };
      if (cfg.name) { st = { ...st, name: cfg.name }; fleet = fleet.map((p) => (String(p.id) === String(id) ? { ...p, name: cfg.name } : p)); }
      if (reconnects) forgetSeen(id);
      if (reconnects || cfg.klipper_overrides) setTimeout(() => loadStatus(false), 4000);
    }}
    ondelete={() => goto(basePath + '/app/printers')} />
{/if}

{#if removeOpen}
  <RemovePrinterDialog printer={{ id, name: st?.name || meta?.name || 'Printer' }}
    onclose={() => (removeOpen = false)}
    onremoved={() => { removeOpen = false; goto(basePath + '/app/printers'); }} />
{/if}

<style>
  .pnote { display: flex; gap: 8px; align-items: flex-start; margin: 0; font-size: calc(14px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); white-space: pre-line; }
  /* ---- the live view behind everything ---- */
  .feed-bg { position: fixed; inset: 0; z-index: -1; pointer-events: none; overflow: hidden;
             background: radial-gradient(80% 75% at 46% 42%, var(--ah-page-top) 0%, var(--ah-page-mid) 45%, var(--ah-page) 100%); }
  .feed-bg :global(img), .feed-bg :global(video) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .feed-bg :global(.badge), .feed-bg :global(.recon) { display: none; }
  /* Darken the edges where the glass sits so text over the feed stays readable. */
  .feed-shade { position: absolute; inset: 0;
    background: linear-gradient(90deg, rgba(14, 20, 26, 0.6) 0%, rgba(14, 20, 26, 0.2) 24%, rgba(14, 20, 26, 0) 45%, rgba(14, 20, 26, 0.25) 66%, rgba(14, 20, 26, 0.6) 100%),
                linear-gradient(180deg, rgba(14, 20, 26, 0.45) 0%, rgba(14, 20, 26, 0) 22%, rgba(14, 20, 26, 0) 60%, rgba(14, 20, 26, 0.6) 100%); }

  .alerts { display: flex; flex-direction: column; gap: 8px; }
  .atext { flex: 1; display: grid; gap: 2px; }
  .amore { font-weight: 400; }
  .acode { opacity: 0.75; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .offline-locate { align-items: flex-start; }
  .ol-body { flex: 1; display: flex; flex-direction: column; gap: 10px; min-width: 0; color: var(--ah-text); }
  .ol-head { display: flex; flex-direction: column; color: var(--ah-chip-warn-text); }
  .tiny { font-size: calc(12px * var(--ophq-text-scale, 1)); }

  /* ---- title and actions ---- */
  .pv-head { display: flex; align-items: center; justify-content: space-between; gap: 14px 24px; flex-wrap: wrap; }
  .pv-title { display: flex; align-items: center; gap: 8px 14px; flex-wrap: wrap; min-width: 0; }
  .pv-title h1 { min-width: 0; margin: 0; font-size: clamp(26px, 2.4vw, 40px); overflow-wrap: anywhere; }
  .pv-title :global(.ah-chip) { padding: 5px 13px; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .toolbar { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px; border-radius: 20px; }
  .tb { display: inline-flex; align-items: center; gap: 7px; height: 36px; padding: 0 12px; border-radius: 12px; border: 1px solid transparent; background: transparent; color: var(--ah-text); font: 600 13px var(--ah-font-sans); cursor: pointer; white-space: nowrap; }
  .tb:hover:not(:disabled) { background: var(--ah-segment); border-color: var(--ah-field-line); }
  .tb:disabled { opacity: 0.45; cursor: default; }
  .tb.on { background: var(--ah-selected); color: var(--ah-text-on-selected); }
  .tb.rm { color: var(--ah-chip-bad-text); }
  .tb.estop { background: var(--ah-danger-bg); border-color: var(--ah-chip-bad-line); color: var(--ah-chip-bad-text); }

  .switcher { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .sw-step { width: 40px; height: 40px; border-radius: 14px; border: 1px solid var(--ah-field-line); background: var(--ah-glass); backdrop-filter: var(--ah-blur); -webkit-backdrop-filter: var(--ah-blur); color: var(--ah-text); display: grid; place-items: center; cursor: pointer; }
  .sw-step:disabled { opacity: 0.45; cursor: default; }
  .sw-pick { width: min(360px, 100%); min-height: 40px; border-radius: 14px; font-weight: 600; }

  /* ---- the view: a window onto the feed, and the panels beside it ---- */
  .pv { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 14px; min-height: 0; }
  .hero { position: relative; display: flex; flex-direction: column; justify-content: space-between; gap: 14px; min-height: 360px;
          border-radius: 28px; border: 1px solid rgba(255, 255, 255, 0.22); padding: 16px; }
  .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .live-pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px; background: rgb(from var(--ah-field) r g b / 0.6); border: 1px solid var(--ah-glass-line); font-size: calc(13px * var(--ophq-text-scale, 1)); font-weight: 600; }
  .live-pill .dot { width: 8px; height: 8px; border-radius: 4px; background: var(--ah-attention); }
  .hero-cam { border-radius: 14px; padding: 4px 8px; }
  .hero-job :global(.card) { background: rgb(from var(--ah-solid-panel) calc(r - 10) calc(g - 12) calc(b - 13) / calc(140 / 255)); }
  .wcol { display: flex; flex-direction: column; gap: 14px; min-height: 0; overflow: auto; padding-right: 2px; }
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .wcol > :global(*), .stack > :global(*) { flex-shrink: 0; }

  /* header section (shown while arranging) */
  .phead { display: flex; align-items: center; gap: 14px; padding: 12px 14px; }
  .pid { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .pthumb { width: 54px; height: 54px; flex: 0 0 auto; border-radius: 12px; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); display: grid; place-items: center; overflow: hidden; }
  .pthumb img { width: 100%; height: 100%; object-fit: contain; padding: 3px; }
  .pnames { min-width: 0; display: flex; flex-direction: column; }
  .pmeta { display: flex; gap: 10px; color: var(--ah-text-3); font-size: calc(12px * var(--ophq-text-scale, 1)); flex-wrap: wrap; }
  .camrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; }

  @media (max-width: 1099px) {
    .pv { grid-template-columns: 1fr; }
    .wcol { overflow: visible; }
    .hero { min-height: 50vh; }
  }
</style>
