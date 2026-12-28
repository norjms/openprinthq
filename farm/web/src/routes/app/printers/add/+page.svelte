<script>
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '#lib/api.js';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import { prettyModel } from '#lib/models.js';
  import { FIRST_INSTALL_SUBNET, defaultSubnet, exampleIp, printerList } from '#lib/subnet.js';
  import { SCANS, KIND_LABEL, countKinds, scanNetwork } from '#lib/networkScan.js';
  import { VENDOR_PORT, vendorForRow, vendorForConnectionType, shouldProbe } from '#lib/addPrinter.js';

  // Connection-type field sets (engine printer_capabilities.py is authoritative).
  const F = {
    name: { key: 'name', label: 'Display name', type: 'text', required: true, ph: 'Voron 2.4 #1' },
    // Placeholder follows the scan subnet (see ipHint below).
    ip: { key: 'ip_address', label: 'IP address or host name', type: 'text', required: true, ph: '192.168.1.50' },
    serial: { key: 'serial_number', label: 'Serial number', type: 'text', required: true, ph: '01P00A' },
    access: { key: 'access_code', label: 'Access code', type: 'text', required: true, ph: 'LAN access code' },
    port: { key: 'moonraker_port', label: 'Moonraker port', type: 'number', def: 7125 },
    apikey: { key: 'moonraker_api_key', label: 'API key', type: 'text', ph: 'optional' },
    apikeyReq: { key: 'moonraker_api_key', label: 'API key', type: 'text', required: true },
    model: { key: 'model', label: 'Model (optional)', type: 'text', ph: 'e.g. Voron 2.4 / X1C / MK4' }
  };

  const vendors = [
    { key: 'bambu', ct: 'bambu', name: 'Bambu Lab', sub: 'X1 · P1 · A1 · H2D', ex: 'X1 Carbon #1', fields: [F.name, F.ip, F.serial, F.access, F.model] },
    { key: 'klipper', ct: 'klipper', name: 'Klipper · Mainsail / Fluidd', sub: 'Voron · RatRig · Creality · Snapmaker U1', ex: 'Voron 2.4 #1',
      note: 'Any Klipper printer exposed through Moonraker (Mainsail or Fluidd). Enter the IP and Moonraker port (default 7125). An API key is only needed if your Moonraker requires one.',
      fields: [F.name, F.ip, F.port, F.apikey, F.model] },
    { key: 'prusa', ct: 'prusalink', name: 'Prusa (PrusaLink)', sub: 'MK4 · XL · CORE One', ex: 'MK4 #1', fields: [F.name, F.ip, F.apikeyReq, F.model] },
    { key: 'octoprint', ct: 'octoprint', name: 'OctoPrint', sub: 'REST API', ex: 'Ender 3 #1', fields: [F.name, F.ip, F.apikeyReq, F.model] },
    { key: 'duet', ct: 'duet', name: 'Duet / RepRap', sub: 'DWC', ex: 'RatRig V-Core #1', fields: [F.name, F.ip, F.model] },
    { key: 'flashforge', ct: 'flashforge', name: 'FlashForge', sub: 'LAN', ex: 'Adventurer 5M #1', fields: [F.name, F.ip, F.model] },
    { key: 'mks', ct: 'mks', name: 'MKS', sub: 'WiFi module', ex: 'Sidewinder X2 #1', fields: [F.name, F.ip, F.model] },
    { key: 'snapmaker', ct: 'snapmaker', name: 'Snapmaker', sub: 'Artisan · J1 · 2.0', ex: 'Artisan #1',
      note: 'First connection: tap Allow on the printer’s touchscreen to authorize OpenPrintHQ Farm.',
      fields: [F.name, F.ip, F.apikey, F.model] }
  ];
  const vendorByKey = Object.fromEntries(vendors.map((v) => [v.key, v]));

  // VENDOR_PORT, the catalog mechanism mapping and vendorForRow live in #lib/addPrinter.js.
  const VENDOR_NAMES = {
    BBL: 'Bambu Lab', Creality: 'Creality', Prusa: 'Prusa', Voron: 'Voron', Ratrig: 'RatRig',
    Snapmaker: 'Snapmaker', Anycubic: 'Anycubic', Elegoo: 'Elegoo', Sovol: 'Sovol', Qidi: 'QIDI',
    FlashForge: 'FlashForge', Raise3D: 'Raise3D', Ultimaker: 'Ultimaker', Artillery: 'Artillery',
    BIQU: 'BIQU', TwoTrees: 'Two Trees', Kingroon: 'Kingroon', Vzbot: 'VzBot'
  };
  const vname = (c) => VENDOR_NAMES[c] || c;

  // ---- catalog (search-first) ----
  let catalog = $state([]);
  let catalogErr = $state(null);
  let catalogLoading = $state(true);
  let query = $state('');

  // A connected Bambu account lets a Bambu printer be added without its access
  // code: the engine reads the code from the account by serial.
  let bambuAccount = $state(null);
  const accountCodes = $derived(!!bambuAccount?.is_authenticated && !bambuAccount?.sign_in_expired);
  const isAccessField = (f) => f.key === 'access_code' && selected?.ct === 'bambu';
  const fieldRequired = (f) => (isAccessField(f) ? !accountCodes : !!f.required);
  const fieldPh = (f) => (isAccessField(f) && accountCodes ? 'Leave empty to use your Bambu account' : (f.ph || ''));

  onMount(async () => {
    try { const d = await api.printerCatalog({ limit: 2000 }); catalog = d.printers || []; }
    catch (e) { catalogErr = e.message || 'catalog unavailable'; }
    finally { catalogLoading = false; }
    try { deploymentMode = (await api.pubConfig()).deployment_mode || 'both'; } catch { /* */ }
    try { bambuAccount = await api.cloudStatus(); } catch { /* no account sign-in */ }
    try { const cs = await api.connectors(); connectors = Array.isArray(cs) ? cs : (cs?.items || []); } catch { /* */ }
    // Start the scan box and IP hint on the network the farm's printers are on.
    try { existing = printerList(await api.printers()); } catch { /* keep the first-install default */ }
    if (!subnetTouched) subnet = defaultSubnet(existing);
    // Deep-link from the Connectors "Scan LAN → Add" flow.
    try {
      const q = new URLSearchParams(window.location.search);
      const vendor = q.get('vendor'); const ip = q.get('ip');
      const conn = q.get('connector'); const serial = q.get('serial'); const model = q.get('model');
      const code = q.get('code');   // raw internal model code (e.g. Bambu 'O1D')
      if (conn) siteConnectorId = conn;
      if (vendor && vendorByKey[vendor]) {
        pickVendor(vendorByKey[vendor]);
        if (ip) values.ip_address = ip;
        if (serial) values.serial_number = serial;
        // Remember the raw code so we can learn code->friendly on submit.
        modelCode = code || '';
        // Prefer a learned friendly name; else use whatever came in (may be the raw code).
        if (code) {
          try { const r = await api.lookupModelName(vendor, code); if (r?.friendly_name) { values.model = r.friendly_name; } else if (model) { values.model = model; } }
          catch { if (model) values.model = model; }
        } else if (model) { values.model = model; }
        if (ip) pickedIp = ip;
      }
    } catch { /* */ }
  });

  // Two dependent dropdowns: manufacturer, then model. A single combined list
  // meant picking from 385 entries at once, and before that it was search-only, // type nothing, see nothing, which is useless to anyone who doesn't already
  // know their model's exact spelling.
  let vendorSel = $state('');
  let modelSel = $state('');

  const makers = $derived.by(() => {
    const seen = new Map();
    for (const r of catalog) {
      const label = vname(r.vendor);
      if (!seen.has(label)) seen.set(label, { label, key: r.vendor, count: 0 });
      seen.get(label).count += 1;
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  });

  const modelsForVendor = $derived.by(() => {
    if (!vendorSel) return [];
    return catalog
      .filter((r) => vname(r.vendor) === vendorSel)
      .sort((a, b) => (a.popularity_rank ?? 9) - (b.popularity_rank ?? 9) || a.model.localeCompare(b.model));
  });

  // Reset the model whenever the manufacturer changes, so a stale pick from the
  // previous vendor can't be submitted.
  function onVendorChange() { modelSel = ''; }
  function onModelChange() {
    const r = modelsForVendor.find((m) => m.model === modelSel);
    if (r) pickCatalog(r);
  }

  const popular = $derived(catalog.filter((r) => (r.popularity_rank ?? 9) <= 1).slice(0, 10));

  const caps = (r) => {
    const c = [];
    if (r.is_multi_nozzle) c.push(r.nozzle_count + '-nozzle');
    if (r.has_chamber_heater) c.push('chamber');
    if (r.has_aux_fan) c.push('aux fan');
    return c;
  };

  let selected = $state(null);
  let pickedCatalog = $state(null);
  let values = $state({});
  let busy = $state(false);
  let err = $state(null);
  // The engine's answer when the printer didn't answer on the chosen connection:
  // { label, port, suggestions: [{ connection_type, port, label }] }.
  let probeMiss = $state(null);
  let checking = $state(false);

  // ---- network discovery ----
  // First install: 192.168.1.0/24. Once printers exist, the first listed printer's /24 (set in onMount).
  let subnet = $state(FIRST_INSTALL_SUBNET);
  let subnetTouched = $state(false);   // the user typed their own; don't overwrite it
  const ipHint = $derived(exampleIp(subnet));
  let scanning = $state(false);
  let scanProgress = $state({ scanned: 0, total: 0 });
  let discovered = $state([]);
  let scanned = $state(false);
  let scanErr = $state(null);
  let pickedIp = $state(null);
  let modelCode = $state('');   // raw discovered model code, for learning code->friendly on add
  let existing = $state([]);
  let hiddenCount = $state(0);

  // ---- OpenPrintHQ Link (B48) ----
  // A farm away from its printers (a cloud machine) cannot scan their network; OpenPrintHQ Link at the printers'
  // site already knows them. Its printers of the chosen kind are offered here, and with a scan's results when
  // they were found on the network scanned.
  const LINK_FAMILY = { bambu: 'bambu', klipper: 'moonraker', prusalink: 'prusalink', octoprint: 'octoprint' };
  let linkAll = $state([]);
  let linkChecked = $state(false);
  async function loadLink() {
    if (linkChecked) return;
    linkChecked = true;
    try { existing = printerList(await api.printers()); } catch { /* keep prior */ }
    try { const r = await api.linkPrinters(); linkAll = r?.enabled ? (r.printers || []) : []; } catch { linkAll = []; }
  }
  const linkFound = $derived(
    selected ? linkAll.filter((p) => p.family === LINK_FAMILY[selected.ct] && !alreadyAdded(p)) : []
  );
  function inSubnet(ip, cidr) {
    const m = String(cidr || '').trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
    const a = String(ip || '').split('.').map(Number);
    if (!m || a.length !== 4 || a.some((x) => !(x >= 0 && x <= 255))) return false;
    const bits = Number(m[5]);
    if (bits < 0 || bits > 32) return false;
    const toInt = (q) => ((q[0] << 24) >>> 0) + (q[1] << 16) + (q[2] << 8) + q[3];
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((toInt(a) & mask) >>> 0) === ((toInt(m.slice(1, 5).map(Number)) & mask) >>> 0);
  }
  const where = (p) => p.link ? `at ${p.site}${p.found_at ? ' (' + p.found_at + ')' : ''}` : p.ip_address;

  // ---- sites (local connectors) ----
  let deploymentMode = $state('both');
  let connectors = $state([]);           // [{id,name,online}]
  let siteConnectorId = $state('');      // '' = Direct (same network as the engine)
  let siteScanning = $state(false);
  let siteScanMsg = $state('');
  const selectedSiteOnline = $derived(connectors.find((c) => String(c.id) === String(siteConnectorId))?.online ?? false);

  function alreadyAdded(p, ct = selected?.ct) {
    const serial = String(p.serial || '').trim().toUpperCase();
    const ip = String(p.ip_address || '').trim();
    return existing.some((e) => {
      const eSerial = String(e.serial_number || '').trim().toUpperCase();
      const eIp = String(e.ip_address || '').trim();
      if (serial && eSerial && serial === eSerial) return true;
      if (ip && eIp && ip === eIp && e.connection_type === ct) return true;
      return false;
    });
  }

  function pick(v) {
    loadLink();
    selected = v; err = null; values = {}; probeMiss = null;
    discovered = []; scanned = false; scanErr = null; pickedIp = null;
    scanProgress = { scanned: 0, total: 0 };
    for (const f of v.fields) if (f.def !== undefined) values[f.key] = f.def;
  }

  function pickCatalog(r) {
    pickedCatalog = r;
    pick(vendorByKey[vendorForRow(r)] || vendorByKey.octoprint);
    values.model = r.model;
  }
  function pickVendor(v) { pickedCatalog = null; pick(v); }
  // Switch to the connection the printer does answer on, keeping what was typed.
  function useSuggestion(s) {
    const v = vendorForConnectionType(vendors, s.connection_type);
    if (!v) return;
    const keep = { name: values.name, ip_address: values.ip_address, model: values.model };
    const row = pickedCatalog;
    pick(v);
    pickedCatalog = row;
    for (const [k, val] of Object.entries(keep)) if (val) values[k] = val;
    values.moonraker_port = s.port;
  }
  // ---- one scan for every kind of printer ----
  let scanKind = $state('all');
  let wide = $state({ running: false, done: false, found: [], hidden: 0, problems: [], scanned: 0, total: 0 });
  async function scanWide() {
    wide = { running: true, done: false, found: [], hidden: 0, problems: [], scanned: 0, total: 0 };
    try { existing = printerList(await api.printers()); } catch { /* keep prior */ }
    try {
      const r = await scanNetwork(api, subnet, scanKind, (scanned, total) => { wide.scanned = scanned; wide.total = total; });
      const fresh = r.found.filter((p) => !alreadyAdded(p, p.connection_type));
      wide = { ...wide, found: fresh, hidden: r.found.length - fresh.length, problems: r.problems };
    } catch (e) { wide = { ...wide, problems: [e?.message || 'The scan failed.'] }; }
    wide = { ...wide, running: false, done: true };
  }
  function pickFound(p) {
    const v = vendorForConnectionType(vendors, p.connection_type);
    if (!v) return;
    pickVendor(v);
    pickDiscovered(p);
    if (p.port && p.connection_type !== 'bambu') values.moonraker_port = p.port;
  }
  function changeSel() { selected = null; pickedCatalog = null; }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isKlipper = $derived(selected?.ct === 'klipper');

  async function scan() {
    const klip = isKlipper;
    scanning = true; scanErr = null; discovered = []; scanned = false; hiddenCount = 0;
    scanProgress = { scanned: 0, total: 0 };
    try {
      try { existing = printerList(await api.printers()); } catch { /* keep prior */ }
      await (klip ? api.discoverKlipperScan(subnet, 1.5) : api.discoverScan(subnet, 1.5));
      for (let i = 0; i < 40; i++) {
        await sleep(1500);
        const s = await (klip ? api.discoverKlipperScanStatus() : api.discoverScanStatus());
        scanProgress = { scanned: s.scanned || 0, total: s.total || 0 };
        if (!s.running) break;
      }
      const scannedHere = await (klip ? api.discoveredKlipperPrinters() : api.discoveredPrinters());
      // OpenPrintHQ Link's printers found on the network scanned, by their address there (B48).
      const viaLink = linkAll.filter((p) => p.family === LINK_FAMILY[selected.ct] && inSubnet(p.found_at, subnet));
      const raw = [...(scannedHere || []), ...viaLink];
      const fresh = raw.filter((p) => !alreadyAdded(p));
      hiddenCount = (raw || []).length - fresh.length;
      discovered = fresh;
    } catch (e) {
      scanErr = e.message || 'scan failed';
    } finally {
      scanning = false; scanned = true;
    }
  }

  // Scan the selected site's LAN through its connector (not the cloud engine).
  async function scanSiteLan() {
    if (!siteConnectorId) return;
    siteScanning = true; siteScanMsg = ''; scanErr = null; discovered = []; scanned = false; hiddenCount = 0;
    try {
      try { existing = printerList(await api.printers()); } catch { /* */ }
      const r = await api.discoverConnector(Number(siteConnectorId), 8000);
      if (!r.connector_online) { siteScanMsg = 'That site’s connector is offline, start the Cloud Client there, then scan again.'; }
      else {
        const raw = (r.devices || []).map((d) => ({ name: d.name, model: d.model, ip_address: d.ip, serial: d.serial, vendor: d.vendor }));
        const fresh = raw.filter((p) => !alreadyAdded(p));
        hiddenCount = raw.length - fresh.length;
        discovered = fresh;
        if (!raw.length) siteScanMsg = 'No printers announced on that LAN during the scan window. Confirm they’re on and in LAN mode.';
      }
    } catch (e) { siteScanMsg = e.message || 'scan failed'; }
    finally { siteScanning = false; scanned = true; }
  }

  function pickDiscovered(p) {
    values.name = values.name || p.name || p.model || `${KIND_LABEL[selected.ct] || 'My'} printer`;
    values.ip_address = p.ip_address;
    if (isKlipper) {
      values.moonraker_port = values.moonraker_port || 7125;
    } else {
      if (p.serial) values.serial_number = p.serial;
      if (p.model) values.model = prettyModel(p.model);
    }
    pickedIp = p.ip_address;
  }

  async function submit(e, skipProbe = false) {
    e?.preventDefault?.();
    busy = true; err = null; probeMiss = null;
    const body = { connection_type: selected.ct };
    for (const f of selected.fields) {
      const val = values[f.key];
      if (val !== undefined && val !== '') body[f.key] = f.type === 'number' ? Number(val) : val;
    }
    // A port the scan or the check found on a printer whose form has no port field.
    if (body.moonraker_port === undefined && values.moonraker_port && selected.ct !== 'bambu') body.moonraker_port = Number(values.moonraker_port);
    // Vendors whose form has no port field still need their real port written,
    // or the engine falls back to the 7125 column default. See VENDOR_PORT.
    if (body.moonraker_port === undefined && VENDOR_PORT[selected.ct] !== undefined) {
      body.moonraker_port = VENDOR_PORT[selected.ct];
    }
    // Connector-routed (remote-LAN) printers aren't reachable directly from a
    // cloud-hosted engine at create time, the relay is stood up AFTER creation.
    // Tell the engine to skip its connect pre-flight so the add can succeed; the
    // connection is validated once the route is active below.
    if (siteConnectorId) body.defer_connection_test = true;
    // Check the printer answers on this connection before saving it, so a wrong
    // type or port is caught here and not as a printer that never connects. An
    // engine without the check (or a check that errors) adds as before.
    if (shouldProbe(selected.ct, { siteConnectorId, skip: skipProbe })) {
      checking = true;
      try {
        const p = await api.engine('/api/v1/printers/probe', { method: 'POST', body: JSON.stringify({
          ip_address: body.ip_address, connection_type: body.connection_type, port: body.moonraker_port
        }) });
        if (p && p.ok === false) { probeMiss = p; busy = false; checking = false; return; }
      } catch { /* no check on this engine; add as before */ }
      checking = false;
    }
    try {
      const created = await api.engine('/api/v1/printers/', { method: 'POST', body: JSON.stringify(body) });
      // Teach the platform this vendor+code -> friendly-name mapping (fill-when-empty;
      // never overwrites a locked or existing entry). Only when we know the raw code.
      if (modelCode && values.model && selected?.ct) {
        try { await api.learnModelName(selected.ct, modelCode, values.model); } catch { /* non-fatal */ }
      }
      // Route this printer through the chosen site (connector). Empty = Direct.
      if (siteConnectorId) {
        const pid = created?.id ?? created?.printer_id;
        if (pid != null) {
          try { await api.savePrinterAutomation({ [pid]: { connector_id: Number(siteConnectorId) } }); }
          catch { /* route can be set later from Settings, Connectors */ }
        }
      }
      goto(basePath + '/app/printers');
    } catch (e2) {
      err = e2.message || 'failed to add printer';
    } finally {
      busy = false;
    }
  }
</script>

<PageTitle page="Add printer" />

<PageHead title="Add a printer" description={selected ? '' : 'Find your printer by brand or model and the right connection is set up for you. Everything connects through your private engine; nothing leaves your network.'}>
  {#snippet actions()}
    <a href="{basePath}/app/printers" class="btn btn-ghost"><Icon name="back" size={16} />Back to printers</a>
  {/snippet}
</PageHead>

{#if !selected}

  <div class="finder card card-pad">
    {#if catalogLoading}
      <p class="muted tiny nores">Loading the printer catalog</p>
    {:else if catalogErr}
      <p class="muted tiny nores">Catalog unavailable ({catalogErr}), pick a platform below, or scan your network.</p>
    {:else}
      <div class="picker">
        <label class="pick">
          <span class="picklabel">Manufacturer</span>
          <select class="input" bind:value={vendorSel} onchange={onVendorChange} aria-label="Manufacturer">
            <option value="">Select a manufacturer</option>
            {#each makers as v}
              <option value={v.label}>{v.label} ({v.count})</option>
            {/each}
          </select>
        </label>

        <label class="pick">
          <span class="picklabel">Model</span>
          <select class="input" bind:value={modelSel} onchange={onModelChange}
                  disabled={!vendorSel} aria-label="Model">
            <option value="">{vendorSel ? 'Select a model' : 'Choose a manufacturer first'}</option>
            {#each modelsForVendor as r}
              <option value={r.model}>{r.model}{caps(r).length ? ', ' + caps(r).join(', ') : ''}</option>
            {/each}
          </select>
        </label>
      </div>

      {#if popular.length && !vendorSel}
        <div class="pop">
          <span class="muted tiny poplabel">Popular</span>
          {#each popular as r}
            <button type="button" class="chip" onclick={() => pickCatalog(r)}>{r.model}</button>
          {/each}
        </div>
      {/if}

      <p class="muted tiny nores">
        Can't see yours? Any Klipper or Moonraker machine works even if the exact model isn't listed, the model only selects the slicing profile.
      </p>
    {/if}

    {#if deploymentMode !== 'remote'}
    <div class="discover" data-testid="scan-all">
      <div class="dtitle"><b>Find printers on your network</b></div>
      <div class="scanrow">
        <select class="input kind" bind:value={scanKind} disabled={wide.running} aria-label="Kind of printer to look for">
          <option value="all">All kinds</option>
          {#each SCANS as k (k.key)}<option value={k.key}>{k.label}</option>{/each}
        </select>
        <input class="input" bind:value={subnet} disabled={wide.running} oninput={() => (subnetTouched = true)} placeholder={FIRST_INSTALL_SUBNET} aria-label="Network to scan" />
        <button type="button" class="btn btn-primary btn-sm" onclick={scanWide} disabled={wide.running}>{wide.running ? 'Scanning' : 'Scan'}</button>
      </div>
      {#if wide.running}
        <div class="bar"><div class="fill" style="width:{wide.total ? Math.round((wide.scanned / wide.total) * 100) : 5}%"></div></div>
      {/if}
      {#if wide.found.length}
        <p class="muted tiny" role="status">Found {countKinds(wide.found)}. Pick one to fill in its details.</p>
        <div class="found">
          {#each wide.found as p (p.connection_type + p.ip_address + (p.serial || ''))}
            <button type="button" class="foundrow" onclick={() => pickFound(p)}>
              <span class="fn">{p.name || prettyModel(p.model) || 'Printer'}{#if p.model && prettyModel(p.model) !== p.name}<span class="muted">, {prettyModel(p.model)}</span>{/if}</span>
              <span class="muted tiny"><span class="chip">{KIND_LABEL[p.connection_type] || p.connection_type}</span> <span class="mono">{p.ip_address}</span></span>
            </button>
          {/each}
        </div>
      {:else if wide.done && !wide.hidden}
        <p class="muted tiny" role="status">No printers answered on this network. Check they are on and that the network is right, or pick the model above and type the address.</p>
      {/if}
      {#if wide.hidden}<p class="muted tiny">{wide.hidden === 1 ? 'One printer found is' : `${wide.hidden} printers found are`} already in the farm.</p>{/if}
      {#each wide.problems as t (t)}<p class="err">{t}</p>{/each}
    </div>
    {/if}
  </div>

  <details class="browse">
    <summary>Or browse by platform</summary>
    <div class="grid vend">
      {#each vendors as v}
        <button class="card card-pad vendor" type="button" onclick={() => pickVendor(v)}>
          <h3>{v.name}</h3>
          <span class="muted">{v.sub}</span>
        </button>
      {/each}
    </div>
  </details>
{:else}
  <form class="card card-pad form" onsubmit={submit}>
    <div class="flex between center">
      <div>
        <h3>{pickedCatalog ? pickedCatalog.model : selected.name}</h3>
        {#if pickedCatalog}<span class="muted tiny">{vname(pickedCatalog.vendor)} · connects via {selected.name}</span>{/if}
      </div>
      <button type="button" class="btn btn-ghost btn-sm" onclick={changeSel}>Change</button>
    </div>

    {#if deploymentMode !== 'local'}
    <div class="field">
      <label for="site">Site {#if connectors.length}<span class="muted tiny">- which network is this printer on?</span>{/if}</label>
      {#if connectors.length}
        <select id="site" class="input" bind:value={siteConnectorId}>
          <option value="">Direct, same network as this instance</option>
          {#each connectors as c}<option value={String(c.id)}>{c.name}{c.online ? '' : ' (offline)'}</option>{/each}
        </select>
        {#if siteConnectorId}
          <p class="muted tiny">Reached through the <b>{connectors.find((c) => String(c.id) === String(siteConnectorId))?.name}</b> connector. {selectedSiteOnline ? '' : 'That connector is currently offline, the printer is saved and will connect when the Cloud Client is running there.'}</p>
        {/if}
      {:else}
        <p class="muted tiny">No local connectors yet. Printers are reached directly on this instance’s network. To add printers on a remote site, set up a connector in <a href="{basePath}/app/settings">Settings, Connectors</a>.</p>
      {/if}
    </div>
    {/if}

    {#if siteConnectorId}
      <div class="discover">
        <div class="dtitle"><b>Find printers on this site’s network</b></div>
        <p class="muted tiny">Scans the <b>{connectors.find((c) => String(c.id) === String(siteConnectorId))?.name}</b> LAN through its connector and fills in what it finds.</p>
        <div class="scanrow">
          <button type="button" class="btn btn-primary btn-sm" onclick={scanSiteLan} disabled={siteScanning || !selectedSiteOnline}>{siteScanning ? 'Scanning' : 'Scan this site'}</button>
          {#if !selectedSiteOnline}<span class="muted tiny">connector offline</span>{/if}
        </div>
        {#if siteScanMsg}<p class="muted tiny">{siteScanMsg}</p>{/if}
        {#if discovered.length}
          <div class="found">
            {#each discovered as p}
              <button type="button" class="foundrow" class:sel={pickedIp === p.ip_address} onclick={() => pickDiscovered(p)}>
                <span class="fn">{p.name || prettyModel(p.model) || 'Printer'}{#if p.model}<span class="muted mono"> · {prettyModel(p.model)}</span>{/if}</span>
                <span class="muted mono tiny">{p.ip_address}{#if p.serial} · {p.serial}{/if}</span>
              </button>
            {/each}
          </div>
          {#if hiddenCount}<p class="muted tiny">{hiddenCount} already-added hidden.</p>{/if}
        {/if}
      </div>
    {:else if deploymentMode === 'local' && (selected.ct === 'bambu' || selected.ct === 'klipper')}
      <div class="discover">
        <div class="dtitle"><b>Find printers on your network</b></div>
        {#if isKlipper}
          <p class="muted tiny">Probes your subnet for Klipper printers running Moonraker (port 7125) and fills in the IP, just give it a name.</p>
        {:else}
          <p class="muted tiny">Scans your subnet for Bambu printers in LAN mode and fills in the IP, serial &amp; model, you just add the access code.</p>
        {/if}
        <div class="scanrow">
          <input class="input" bind:value={subnet} oninput={() => (subnetTouched = true)} placeholder={FIRST_INSTALL_SUBNET} aria-label="Subnet to scan" />
          <button type="button" class="btn btn-primary btn-sm" onclick={scan} disabled={scanning}>
            {scanning ? 'Scanning' : 'Scan'}
          </button>
        </div>
        {#if scanning}
          <div class="bar"><div class="fill" style="width:{scanProgress.total ? Math.round((scanProgress.scanned / scanProgress.total) * 100) : 5}%"></div></div>
          <p class="muted tiny">Scanned {scanProgress.scanned}{scanProgress.total ? ' / ' + scanProgress.total : ''} hosts</p>
        {/if}
        {#if scanErr}<p class="err">{scanErr}</p>{/if}
        {#if discovered.length}
          <div class="found">
            {#each discovered as p}
              <button type="button" class="foundrow" class:sel={pickedIp === p.ip_address} onclick={() => pickDiscovered(p)}>
                <span class="fn">{p.name || prettyModel(p.model) || (isKlipper ? 'Klipper printer' : 'Bambu printer')}{#if p.model && !isKlipper}<span class="muted mono"> · {prettyModel(p.model)}</span>{/if}</span>
                <span class="muted mono tiny">{where(p)}{#if !isKlipper && p.serial} · {p.serial}{/if}{#if p.link} · through OpenPrintHQ Link{/if}</span>
              </button>
            {/each}
          </div>
          {#if hiddenCount}<p class="muted tiny">{hiddenCount} already-added printer{hiddenCount > 1 ? 's' : ''} hidden.</p>{/if}
        {:else if scanned && !scanning}
          {#if hiddenCount}
            <p class="muted tiny">All {hiddenCount} discovered printer{hiddenCount > 1 ? 's are' : ' is'} already added.</p>
          {:else if isKlipper}
            <p class="muted tiny">No Klipper printers found. Confirm Moonraker is reachable on port 7125, or enter details manually below.</p>
          {:else}
            <p class="muted tiny">No printers found. Confirm LAN-only mode is on, or enter details manually below.</p>
          {/if}
        {/if}
      </div>
    {/if}

    {#if linkFound.length}
      <div class="discover" data-testid="link-printers">
        <div class="dtitle"><b>Printers OpenPrintHQ Link sees</b></div>
        <p class="muted tiny">At your printer sites, reached through OpenPrintHQ Link. Pick one to fill in its details{selected.ct === 'bambu' ? ', then add its access code' : ''}.</p>
        <div class="found">
          {#each linkFound as p}
            <button type="button" class="foundrow" class:sel={pickedIp === p.ip_address} onclick={() => pickDiscovered(p)}>
              <span class="fn">{p.name || prettyModel(p.model) || 'Printer'}{#if p.model}<span class="muted mono"> · {prettyModel(p.model)}</span>{/if}{#if !p.online}<span class="muted"> · offline</span>{/if}</span>
              <span class="muted mono tiny">{where(p)}{#if p.serial} · {p.serial}{/if}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#each selected.fields as f}
      <div class="field">
        <label for={f.key}>{f.label}{fieldRequired(f) ? ' *' : ''}</label>
        <input id={f.key} class="input" type={f.type}
               placeholder={f.key === 'name' ? (selected.ex || f.ph || '') : f.key === 'ip_address' ? ipHint : fieldPh(f)}
               required={fieldRequired(f)} bind:value={values[f.key]} />
        {#if f.key === 'ip_address'}
          <p class="muted fhint">A name your router knows, such as voron.lan, works too and keeps working when the address changes. Names ending in .local often don't, because the farm runs in a container.</p>
        {/if}
        {#if isAccessField(f)}
          {#if accountCodes}
            <p class="muted fhint">Leave empty and the code comes from your Bambu account{bambuAccount?.email ? ` (${bambuAccount.email})` : ''}. The printer must be bound to that account.</p>
          {:else}
            <p class="muted fhint">Or <a href="{basePath}/app/settings">sign in to your Bambu account in Settings</a> and leave this empty.</p>
          {/if}
        {/if}
      </div>
    {/each}
    {#if selected.note}<p class="muted note">{selected.note}</p>{/if}
    {#if err}<p class="err">{err}</p>{/if}
    {#if probeMiss}
      <div class="probemiss" data-testid="probe-miss">
        {#if probeMiss.suggestions?.length}
          <p><b>{values.ip_address}</b> didn't answer as {probeMiss.label} on port {probeMiss.port}. It does answer as:</p>
          <div class="flex gap">
            {#each probeMiss.suggestions as s}
              <button type="button" class="btn btn-primary btn-sm" onclick={() => useSuggestion(s)}>Use {s.label} on port {s.port}</button>
            {/each}
          </div>
        {:else}
          <p><b>{values.ip_address}</b> didn't answer as {probeMiss.label} on port {probeMiss.port}, or as any other printer connection. Check the printer is on and the address is right.</p>
        {/if}
        <div><button type="button" class="btn btn-ghost btn-sm" onclick={() => submit(null, true)} disabled={busy}>Add anyway</button></div>
      </div>
    {/if}
    <div class="flex gap">
      <button class="btn btn-primary" disabled={busy}>{busy ? (checking ? 'Checking' : 'Connecting') : 'Add printer'}</button>
      <a href="{basePath}/app/printers" class="btn btn-ghost">Cancel</a>
    </div>
  </form>
{/if}

<style>
  .scanrow .kind { max-width: 260px; }
  .fhint { font-size: 0.8rem; margin: 0.3rem 0 0; }
  .head { display: flex; align-items: center; justify-content: space-between; }
  .head h1 { margin: 0; }
  .lead { margin: 0.4rem 0 1.2rem; max-width: 62ch; }
  .finder { margin-bottom: 1rem; }
  .search { width: 100%; font-size: 1.05rem; padding: 0.8rem 1rem; }
  .results { display: flex; flex-direction: column; gap: 0.35rem; margin-top: 0.8rem; max-height: 46vh; overflow-y: auto; }
  .picker { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
  @media (max-width: 640px) { .picker { grid-template-columns: 1fr; } }
  .pick { display: grid; gap: 0.3rem; }
  .picklabel { font-size: 0.78rem; color: var(--muted, #999); }
  .pick select:disabled { opacity: 0.55; cursor: not-allowed; }
  .resrow { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; text-align: left;
    padding: 0.6rem 0.8rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm);
    background: var(--ophq-surface); cursor: pointer; transition: border 0.12s, background 0.12s; }
  .resrow:hover { border-color: var(--ophq-primary); background: var(--ophq-primary-dim); }
  .rmain { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; }
  .rm { color: var(--ophq-text); font-size: 0.96rem; }
  .rv { font-size: 0.8rem; }
  .rmeta { display: flex; align-items: center; gap: 0.35rem; flex-shrink: 0; }
  .conn { font-size: 0.72rem; font-weight: 600; color: var(--ophq-primary); background: var(--ophq-primary-dim);
    padding: 0.12rem 0.5rem; border-radius: 999px; }
  .cap { font-size: 0.68rem; color: var(--ophq-text-2); background: var(--ophq-bg-2);
    border: 1px solid var(--ophq-border); padding: 0.1rem 0.42rem; border-radius: 999px; }
  .nores { margin-top: 0.8rem; }
  .pop { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.8rem; }
  .poplabel { margin-right: 0.2rem; }
  .chip { font-size: 0.82rem; padding: 0.34rem 0.7rem; border: 1px solid var(--ophq-border);
    border-radius: 999px; background: var(--ophq-surface); color: var(--ophq-text); cursor: pointer; transition: border 0.12s; }
  .chip:hover { border-color: var(--ophq-primary); }
  .scanrow2 { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: 1rem;
    padding-top: 0.9rem; border-top: 1px solid var(--ophq-border); }
  .browse { margin-top: 0.4rem; }
  .browse summary { cursor: pointer; color: var(--ophq-text-2); font-size: 0.9rem; padding: 0.3rem 0; user-select: none; }
  .vend { grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); margin: 0.8rem 0 0.4rem; }
  .vendor { text-align: left; cursor: pointer; transition: border 0.15s, transform 0.15s; color: var(--ophq-text); }
  .vendor:hover { border-color: var(--ophq-primary); transform: translateY(-2px); }
  .vendor h3 { margin: 0 0 0.3rem; font-size: 1.02rem; color: var(--ophq-text); }
  .form { max-width: 460px; }
  .form h3 { margin: 0 0 0.2rem; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; }
  .probemiss { display: grid; gap: 0.55rem; margin: 0.2rem 0 0.9rem; padding: 0.75rem 0.9rem;
    border: 1px solid var(--ophq-warning, var(--ophq-border)); border-radius: var(--radius-sm); }
  .probemiss p { margin: 0; font-size: 0.9rem; line-height: 1.5; }
  .note { font-size: 0.83rem; margin: -0.2rem 0 0.6rem; line-height: 1.5; }
  .discover { border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); padding: 1rem; margin: 0.6rem 0 1.2rem; background: var(--ophq-bg-2); }
  .dtitle { margin-bottom: 0.2rem; }
  .tiny { font-size: 0.8rem; }
  .scanrow { display: flex; gap: 0.5rem; margin: 0.7rem 0 0.4rem; }
  .scanrow .input { flex: 1; }
  .bar { height: 8px; background: var(--ophq-bg); border: 1px solid var(--ophq-border); border-radius: 999px; overflow: hidden; margin: 0.5rem 0 0.2rem; }
  .fill { height: 100%; background: linear-gradient(90deg, var(--ophq-primary), var(--ophq-primary-2)); transition: width 0.3s ease; }
  .found { display: flex; flex-direction: column; gap: 0.4rem; margin: 0.6rem 0; }
  .foundrow { display: flex; flex-direction: column; gap: 0.15rem; text-align: left; padding: 0.55rem 0.7rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); cursor: pointer; transition: border 0.15s; }
  .foundrow:hover { border-color: var(--ophq-primary); }
  .foundrow.sel { border-color: var(--ophq-primary); background: var(--ophq-primary-dim); }
  .foundrow .fn { font-weight: 600; color: var(--ophq-text); font-size: 0.92rem; }
</style>
