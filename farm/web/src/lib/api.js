// OpenPrintHQ browser API client
// SPDX-License-Identifier: AGPL-3.0-or-later
// Talks to the control-plane (via the /api proxy) for account + instance data,
// and, once provisioned, to the user's own engine instance.

import { base as basePath } from '#lib/base.js';
import { probeSession, isSessionExpired, authExpiredError, signedOut } from './session.js';
import { printCoverPath } from './printPicture.js';
import { learnRights } from './rights.js';
import { engineStreamFor } from './cameraChoice.js';

const base = basePath + '/api';

async function req(path, opts = {}) {
  const { headers: optHeaders, ...rest } = opts;
  const headers = { ...(optHeaders || {}) };
  // Only advertise a JSON body when there actually is one. A bodyless
  // POST/DELETE that still sends `content-type: application/json` makes the
  // Fastify gateway reject it with 400 ("body cannot be empty"), which broke
  // every no-body action (queue start/cancel/stop/delete, printer controls).
  if (rest.body !== undefined && !('content-type' in headers)) {
    headers['content-type'] = 'application/json';
  }
  // Once the sign-in is known to have expired every call would only bounce off
  // the gateway's sign-in redirect, so fail fast with the real reason.
  if (isSessionExpired()) throw authExpiredError();
  let res;
  try {
    res = await fetch(base + path, {
      headers,
      credentials: 'include',
      ...rest
    });
  } catch (e) {
    // A bare network error is what an expired forward-auth session looks like
    // from fetch (see session.js). Tell the two apart before blaming the engine.
    if (await probeSession()) throw authExpiredError();
    throw e;
  }
  if (res.status === 401 && path === '/me') signedOut();
  if (!res.ok) {
    let detail;
    try { detail = await res.json(); } catch { detail = null; }
    // Engine/gateway errors come in several shapes: a plain string, a FastAPI
    // validation array, or a structured object like {detail:{code,message}}.
    // Flatten to a human message so callers can just use e.message (and never
    // render "[object Object]").
    const d = detail && (detail.detail ?? detail.error ?? detail.message);
    let msg;
    if (typeof d === 'string') msg = d;
    else if (Array.isArray(d)) msg = d.map((x) => x?.msg || (typeof x === 'string' ? x : '')).filter(Boolean).join('; ');
    else if (d && typeof d === 'object') msg = d.message || d.detail || d.msg;
    msg = msg || (typeof detail?.error === 'string' ? detail.error : '') || res.statusText || 'request failed';
    // A step that hands out access needs the password typed in the last minutes: the hub's guard asks for it.
    if (res.status === 403 && res.headers.get('sign-in-again') === '1') window.ophqSession?.ask(msg);
    throw Object.assign(new Error(msg), { status: res.status, detail });
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

// Filament inventory has two engine backends with the same spool shape: the
// built-in one (/inventory) and the tenant's Spoolman (/spoolman/inventory).
// The engine's own setting says which is live; it is cached briefly so a page
// making several inventory calls asks once.
let invCache = null;
async function inv(path) {
  if (!invCache || Date.now() - invCache.at > 30000) {
    const s = await req('/engine/api/v1/settings').catch(() => null);
    const on = s && (s.spoolman_enabled === true || s.spoolman_enabled === 'true');
    invCache = { at: Date.now(), base: on ? '/engine/api/v1/spoolman/inventory' : '/engine/api/v1/inventory', spoolman: !!on };
  }
  return invCache.base + path;
}
export function resetInventoryMode() { invCache = null; }

export const api = {
  health: () => req('/health'),
  me: async () => { const me = await req('/me'); learnRights(me); return me; },
  // Per-user Look & Feel (theme mode, colour overrides, text scale, a11y, branding).
  appearance: () => req('/appearance'),
  saveAppearance: (config) => req('/appearance', { method: 'PUT', body: JSON.stringify(config) }),
  // Public SITE branding (owner's branding) for the logged-out landing page.
  pubBranding: () => req('/pub/branding'),
  myInstance: () => req('/instance'),
  provision: () => req('/instance/provision', { method: 'POST' }),
  claim: (code) => req('/instance/claim', { method: 'POST', body: JSON.stringify({ code }) }),
  stats: () => req('/instance/stats'),
  // Public signup (invite code -> Authentik user + instance).
  signupInfo: () => req('/pub/signup-info'),
  adminSettings: () => req('/admin/settings'),
  saveAdminSettings: (body) => req('/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),
  testTurn: () => req('/admin/settings/turn-test', { method: 'POST' }),
  // Per-tenant log destination: scoped to the caller, never the whole platform.
  logSettings: () => req('/settings/logging'),
  saveLogSettings: (log_url) => req('/settings/logging', { method: 'PUT', body: JSON.stringify({ log_url }) }),
  // ---- printer model-name mapping (friendly names for internal codes) ----
  lookupModelName: (vendor, code) => req('/model-names/lookup?vendor=' + encodeURIComponent(vendor) + '&code=' + encodeURIComponent(code)),
  learnModelName: (vendor, code, friendly_name) => req('/model-names/learn', { method: 'POST', body: JSON.stringify({ vendor, code, friendly_name }) }),
  adminModelNames: () => req('/admin/model-names'),
  saveModelName: (body) => req('/admin/model-names', { method: 'PUT', body: JSON.stringify(body) }),
  lockModelName: (vendor, code, locked) => req('/admin/model-names/lock', { method: 'PATCH', body: JSON.stringify({ vendor, code, locked }) }),
  deleteModelName: (vendor, code) => req('/admin/model-names', { method: 'DELETE', body: JSON.stringify({ vendor, code }) }),
  signup: (body) => req('/pub/signup', { method: 'POST', body: JSON.stringify(body) }),
  // Owner-only admin (invites, users, instances, usage).
  adminSummary: () => req('/admin/summary'),
  adminInvites: () => req('/admin/invites'),
  createInvite: (body) => req('/admin/invites', { method: 'POST', body: JSON.stringify(body || {}) }),
  revokeInvite: (code) => req('/admin/invites/' + encodeURIComponent(code), { method: 'DELETE' }),
  adminUsers: () => req('/admin/users'),
  adminInstances: () => req('/admin/instances'),
  adminProvision: (body) => req('/admin/instances', { method: 'POST', body: JSON.stringify(body) }),
  adminFeatures: () => req('/admin/features'),
  setInstanceFeature: (id, key, enabled) => req('/admin/instances/' + id + '/features', { method: 'PUT', body: JSON.stringify({ key, enabled }) }),
  setInstanceQuota: (id, quotaMb) => req('/admin/instances/' + id + '/quota', { method: 'PUT', body: JSON.stringify({ quotaMb }) }),
  // Proxy straight to the logged-in user's engine (frontend-first model).
  engine: (path, opts) => req('/engine' + path, opts),
  // The farm's own filaments: on printer screens through the Bambu account, in the slicer as system filaments.
  filaments: () => req('/filaments'),
  filamentDefaults: (type, base) => req('/filaments/defaults?type=' + encodeURIComponent(type) + '&base=' + encodeURIComponent(base || '')),
  // What a printer's slot can be set to, by maker: the slicer's filaments for it and the farm's own.
  slotFilaments: (printerId) => req('/filaments/slots?printer=' + encodeURIComponent(printerId)),
  addFilament: (body) => req('/filaments', { method: 'POST', body: JSON.stringify(body) }),
  addFilaments: (filaments) => req('/filaments/several', { method: 'POST', body: JSON.stringify({ filaments }) }),
  saveFilament: (id, body) => req('/filaments/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  deleteFilament: (id) => req('/filaments/' + id, { method: 'DELETE' }),
  sendFilaments: () => req('/filaments/send', { method: 'POST' }),
  filamentsOnline: (q) => req('/filaments/online?q=' + encodeURIComponent(q)),
  filamentOnlineFiles: (source, id) => req('/filaments/online/' + encodeURIComponent(source) + '?id=' + encodeURIComponent(id)),

  printers: () => req('/engine/api/v1/printers/'),
  // Bambu discovery (Docker path = per-host unicast SSDP subnet scan).
  discoverScan: (subnet, timeout = 1.5) =>
    req('/engine/api/v1/discovery/scan', { method: 'POST', body: JSON.stringify({ subnet, timeout }) }),
  discoverScanStatus: () => req('/engine/api/v1/discovery/scan/status'),
  discoveredPrinters: () => req('/engine/api/v1/discovery/printers'),
  // Klipper/Moonraker discovery (subnet probe of port 7125).
  discoverKlipperScan: (subnet, timeout = 1.5) =>
    req('/engine/api/v1/discovery/klipper/scan', { method: 'POST', body: JSON.stringify({ subnet, timeout }) }),
  discoverKlipperScanStatus: () => req('/engine/api/v1/discovery/klipper/scan/status'),
  discoveredKlipperPrinters: () => req('/engine/api/v1/discovery/klipper/printers'),
  // Every other kind: PrusaLink, OctoPrint, Duet, Snapmaker and FlashForge, each with its connection_type and port.
  discoverOthersScan: (subnet, timeout = 1.5) =>
    req('/engine/api/v1/discovery/others/scan', { method: 'POST', body: JSON.stringify({ subnet, timeout }) }),
  discoverOthersScanStatus: () => req('/engine/api/v1/discovery/others/scan/status'),
  discoveredOthers: () => req('/engine/api/v1/discovery/others/printers'),
  // The nozzles fitted (reported by the printer, or set by hand) and the hours it has printed in all.
  printerNozzles: (id) => req('/engine/api/v1/printers/' + id + '/nozzles'),
  setPrinterNozzle: (id, i, body) => req('/engine/api/v1/printers/' + id + '/nozzles/' + i, { method: 'PUT', body: JSON.stringify(body) }),
  clearPrinterNozzle: (id, i) => req('/engine/api/v1/printers/' + id + '/nozzles/' + i, { method: 'DELETE' }),
  setPrinterHours: (id, hours) => req('/engine/api/v1/maintenance/printers/' + id + '/hours?total_hours=' + encodeURIComponent(hours), { method: 'PATCH' }),
  // ---- OrcaSlicer printer catalog (control-command framework import mechanism) ----
  // Lets the add-printer flow offer every OrcaSlicer-supported model + its comm
  // mechanism + capability flags. See db/control-framework/.
  printerCatalog: (params = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
    return req('/engine/api/v1/printers/catalog' + (q.toString() ? '?' + q : ''));
  },
  printerCatalogMechanisms: () => req('/engine/api/v1/printers/catalog/mechanisms'),
  printerCatalogCommands: (catalogId) => req('/engine/api/v1/printers/catalog/' + catalogId + '/commands'),
  printer: (id) => req('/engine/api/v1/printers/' + id),
  // ---- Printer groups ----
  // A group is a queue target: a job aimed at a group runs on whichever member
  // frees up first (engine scheduler picks per tick). Membership is many-to-many,
  // so a printer can sit in several groups.
  printerGroups: () => req('/engine/api/v1/printer-groups'),
  printerGroup: (id) => req('/engine/api/v1/printer-groups/' + id),
  createPrinterGroup: (body) =>
    req('/engine/api/v1/printer-groups', { method: 'POST', body: JSON.stringify(body) }),
  updatePrinterGroup: (id, body) =>
    req('/engine/api/v1/printer-groups/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  // 409 when pending queue items still target the group; surface the detail.
  deletePrinterGroup: (id) =>
    req('/engine/api/v1/printer-groups/' + id, { method: 'DELETE' }),
  addPrinterToGroup: (id, printerId) =>
    req('/engine/api/v1/printer-groups/' + id + '/printers/' + printerId, { method: 'POST' }),
  removePrinterFromGroup: (id, printerId) =>
    req('/engine/api/v1/printer-groups/' + id + '/printers/' + printerId, { method: 'DELETE' }),
  // Update a printer record (name, ip_address, mac_address, chamber_heater,
  // show_filament_panel, ). Changing ip_address re-links + reconnects engine-side.
  updatePrinter: (id, body) =>
    req('/engine/api/v1/printers/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  // Delete a printer from the dashboard. delete_archives=false PRESERVES print
  // archives/history (they're orphaned, not deleted); the engine also un-assigns
  // any queued jobs (printer_id→null) rather than cascade-deleting them.
  deletePrinter: (id) =>
    req('/engine/api/v1/printers/' + id + '?delete_archives=false', { method: 'DELETE' }),
  printerStatus: (id) => req('/engine/api/v1/printers/' + id + '/status'),
  // action: 'print/pause' | 'print/resume' | 'print/stop' | 'connect' | 'disconnect' | 'refresh-status'
  printerAction: (id, action) =>
    req('/engine/api/v1/printers/' + id + '/' + action, { method: 'POST' }),
  // ---- printer automation: bed ejection / continuous printing (#20) ----
  printerAutomation: () => req('/printer-automation'),
  savePrinterAutomation: (map) => req('/printer-automation', { method: 'PUT', body: JSON.stringify(map) }),
  // The engine runs these itself, also with no page open: a profile, and whether a printer uses it after each print.
  ejectionProfiles: () => req('/engine/api/v1/ejection-profiles'),
  saveEjectionProfile: (p, id = null) => req('/engine/api/v1/ejection-profiles' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: JSON.stringify(p) }),
  deleteEjectionProfile: (id) => req('/engine/api/v1/ejection-profiles/' + id, { method: 'DELETE' }),
  ejectStatus: (id) => req('/engine/api/v1/printers/' + id + '/eject'),
  ejectNow: (id) => req('/engine/api/v1/printers/' + id + '/eject', { method: 'POST' }),
  // ---- plate check: is the plate empty, by the camera ----
  platePictures: (id) => req('/engine/api/v1/printers/' + id + '/camera/plate-detection/references'),
  platePicture: (id, index, size = 150) => `${base}/engine/api/v1/printers/${encodeURIComponent(id)}/camera/plate-detection/references/${index}/thumbnail?size=${size}`,
  takePlatePicture: (id, { notReady = false, label = '' } = {}) =>
    req('/engine/api/v1/printers/' + id + '/camera/plate-detection/calibrate?' + new URLSearchParams({ not_ready: notReady, ...(label ? { label } : {}) }), { method: 'POST' }),
  deletePlatePicture: (id, index) => req('/engine/api/v1/printers/' + id + '/camera/plate-detection/references/' + index, { method: 'DELETE' }),
  checkPlate: (id) => req('/engine/api/v1/printers/' + id + '/camera/check-plate?include_debug_image=true'),
  // ---- raw g-code console / macros (#23) + Klipper tuning (#24) ----
  sendGcode: (id, command) =>
    req('/engine/api/v1/printers/' + id + '/gcode', { method: 'POST', body: JSON.stringify({ command }) }),
  klipperLevel: (id) => req('/engine/api/v1/printers/' + id + '/klipper/level', { method: 'POST' }),
  klipperEmergencyStop: (id) => req('/engine/api/v1/printers/' + id + '/klipper/emergency-stop', { method: 'POST' }),
  // Realtime Klipper console: recent gcode responses (server.gcode_store) +
  // toolhead homed_axes. Read-only Moonraker passthrough; poll it for the console.
  klipperConsole: (id, count = 120) => req('/engine/api/v1/printers/' + id + '/klipper/console?count=' + count),
  // ---- fleet firmware (transport-aware: Bambu wiki / Klipper Moonraker) ----
  firmwareUpdates: () => req('/engine/api/v1/firmware/updates'),
  // ---- failure analysis ----
  failureAnalysis: (days = 30) => req('/engine/api/v1/archives/analysis/failures?period_days=' + days),
  // ---- projects ----
  projects: () => req('/engine/api/v1/projects/'),
  project: (id) => req('/engine/api/v1/projects/' + id),
  createProject: (body) => req('/engine/api/v1/projects/', { method: 'POST', body: JSON.stringify(body) }),
  projectArchives: (id) => req('/engine/api/v1/projects/' + id + '/archives'),
  projectQueue: (id) => req('/engine/api/v1/projects/' + id + '/queue'),
  // BOM / bill of materials (#22)
  projectBom: (id) => req('/engine/api/v1/projects/' + id + '/bom'),
  addBomItem: (id, body) => req('/engine/api/v1/projects/' + id + '/bom', { method: 'POST', body: JSON.stringify(body) }),
  updateBomItem: (id, itemId, body) => req('/engine/api/v1/projects/' + id + '/bom/' + itemId, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteBomItem: (id, itemId) => req('/engine/api/v1/projects/' + id + '/bom/' + itemId, { method: 'DELETE' }),
  // Versions: every send from OrcaSlicer and every re-slice is kept as a folder under the project, with the
  // project file and the sliced plates. { project_id, root_folder_id, versions: [{ folder_id, name, files }] }
  projectVersions: (id) => req('/engine/api/v1/projects/' + id + '/versions'),
  createProjectVersion: (id, label) =>
    req('/engine/api/v1/projects/' + id + '/versions', { method: 'POST', body: JSON.stringify(label ? { label } : {}) }),
  // ---- inventory (spools) ----
  // Make sure the tenant's Spoolman is up (and existing spools moved into it)
  // before the inventory is read. Returns { mode: 'spoolman' | 'internal' }.
  filamentBackend: async () => { const r = await req('/filament-backend'); resetInventoryMode(); return r; },
  inventoryIsSpoolman: async () => { await inv(''); return invCache.spoolman; },
  spoolsInv: async () => req(await inv('/spools')),
  // Storage locations are mode-agnostic in the engine (synced with Spoolman).
  spoolLocations: () => req('/engine/api/v1/inventory/locations'),
  addSpool: async (body) => req(await inv('/spools'), { method: 'POST', body: JSON.stringify(body) }),
  addSpoolsBulk: async (spool, quantity) => req(await inv('/spools/bulk'), { method: 'POST', body: JSON.stringify({ spool, quantity }) }),
  updateSpool: async (id, body) => req(await inv('/spools/' + id), { method: 'PATCH', body: JSON.stringify(body) }),
  allSpools: async () => req(await inv('/spools') + '?include_archived=true'),
  // Several at once. action: update ({ ids, update }), archive, restore or delete ({ ids }). Answers { errors: [{ id, detail }] }.
  spoolsBulk: async (action, ids, update) => {
    const errors = [];
    for (let i = 0; i < ids.length; i += 500) {
      const r = await req(await inv('/spools/bulk-' + action), { method: 'POST', body: JSON.stringify(update ? { ids: ids.slice(i, i + 500), update } : { ids: ids.slice(i, i + 500) }) });
      errors.push(...(r?.errors || []));
    }
    return { errors };
  },
  // Loaded filament that counts as the one asked for: whole materials, and pairs someone chose on a job.
  filamentAliases: () => req('/engine/api/v1/filament-matching/aliases'),
  filamentAliasDelete: (id) => req('/engine/api/v1/filament-matching/aliases/' + id, { method: 'DELETE' }),
  archiveSpool: async (id) => req(await inv('/spools/' + id + '/archive'), { method: 'POST' }),
  // Slot bindings: which spool feeds which printer slot. Klipper printers use
  // the external slot (ams 255, tray 0), which is what usage is charged to.
  slotAssignments: async () => {
    const sm = (await inv('')) && invCache.spoolman;
    return req(sm ? '/engine/api/v1/spoolman/inventory/slot-assignments/all' : '/engine/api/v1/inventory/assignments');
  },
  // move: a spool is in one place only, so it leaves the slot it was in.
  assignSpool: async (spoolId, printerId, amsId, trayId) => {
    const sm = (await inv('')) && invCache.spoolman;
    return sm
      ? req('/engine/api/v1/spoolman/inventory/slot-assignments', { method: 'POST', body: JSON.stringify({ spoolman_spool_id: spoolId, printer_id: printerId, ams_id: amsId, tray_id: trayId, move: true }) })
      : req('/engine/api/v1/inventory/assignments', { method: 'POST', body: JSON.stringify({ spool_id: spoolId, printer_id: printerId, ams_id: amsId, tray_id: trayId, move: true }) });
  },
  unassignSpool: async (a) => {
    const sm = (await inv('')) && invCache.spoolman;
    return sm
      ? req('/engine/api/v1/spoolman/inventory/slot-assignments/' + a.spoolman_spool_id, { method: 'DELETE' })
      : req('/engine/api/v1/inventory/assignments/' + a.printer_id + '/' + a.ams_id + '/' + a.tray_id, { method: 'DELETE' });
  },
  // ---- cloud (Bambu / OrcaSlicer cloud presets) ----
  cloudStatus: () => req('/engine/api/v1/cloud/status'),
  // Bambu account sign-in. The engine talks to Bambu and keeps the token;
  // email and password only pass through. Add printer reads a Bambu printer's
  // access code from this account when the code is left empty.
  cloudLogin: (body) => req('/engine/api/v1/cloud/login', { method: 'POST', body: JSON.stringify(body) }),
  cloudVerify: (body) => req('/engine/api/v1/cloud/verify', { method: 'POST', body: JSON.stringify(body) }),
  cloudLogout: () => req('/engine/api/v1/cloud/logout', { method: 'POST' }),
  cloudDevices: () => req('/engine/api/v1/cloud/devices'),
  // ---- old keys of the engine itself (ApiKeys.svelte) ----
  apiKeys: () => req('/engine/api/v1/api-keys/'),
  updateApiKey: (id, body) => req('/engine/api/v1/api-keys/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteApiKey: (id) => req('/engine/api/v1/api-keys/' + id, { method: 'DELETE' }),
  // ---- integrations (Home Assistant / Homepage / Prometheus) ----
  integrationToken: () => req('/integration-token'),
  regenIntegrationToken: () => req('/integration-token/regenerate', { method: 'POST' }),
  // ---- access keys: durable print-host tokens for the browser extension ----
  // Control-plane, not engine: these have to resolve to a tenant before any
  // engine is known, which an engine-held key cannot do.
  accessKeys: () => req('/access-keys'),
  createAccessKey: (body) => req('/access-keys', { method: 'POST', body: JSON.stringify(body) }),
  revokeAccessKey: (id) => req('/access-keys/' + encodeURIComponent(id), { method: 'DELETE' }),
  // Integration keys (control-plane /api/api-keys, ophqk_): read, submit or control over the whole engine API,
  // for the OpenPrintHQ hub, n8n and scripts. Not the engine's own webhook keys (apiKeys above).
  integrationKeys: () => req('/api-keys'),
  createIntegrationKey: (body) => req('/api-keys', { method: 'POST', body: JSON.stringify(body) }),
  revokeIntegrationKey: (id) => req('/api-keys/' + encodeURIComponent(id), { method: 'DELETE' }),
  // ---- archives / timelapses ----
  archive: (id) => req('/engine/api/v1/archives/' + id),
  archives: (limit = 60) => req('/engine/api/v1/archives/?limit=' + limit),
  // Every print that has a video, however old.
  timelapses: async () => {
    const all = [];
    for (let offset = 0; ; offset += 200) {
      const d = await req(`/engine/api/v1/archives/?has_timelapse=true&limit=200&offset=${offset}`);
      const rows = Array.isArray(d) ? d : (d?.items || d?.archives || []);
      all.push(...rows);
      if (rows.length < 200) return all;
    }
  },
  printCoverUrl: (status) => { const path = printCoverPath(status); return path && base + path; },
  archiveThumbUrl: (id) => base + '/engine/api/v1/archives/' + id + '/thumbnail',
  archiveTimelapseUrl: (id) => base + '/engine/api/v1/archives/' + id + '/timelapse',
  // ---- Obico AI failure detection ----
  obicoStatus: () => req('/engine/api/v1/obico/status'),
  obicoTest: (body) => req('/engine/api/v1/obico/test-connection', { method: 'POST', body: JSON.stringify(body) }),
  // ---- maintenance ----
  maintenancePrinter: (pid) => req('/engine/api/v1/maintenance/printers/' + pid),
  maintenanceOverview: () => req('/engine/api/v1/maintenance/overview'),
  maintenancePerform: (itemId, body) => req('/engine/api/v1/maintenance/items/' + itemId + '/perform', { method: 'POST', body: JSON.stringify(body || {}) }),
  maintenanceTypes: () => req('/engine/api/v1/maintenance/types'),
  maintenanceAssign: (pid, typeId) => req('/engine/api/v1/maintenance/printers/' + pid + '/assign/' + typeId, { method: 'POST' }),
  // ---- notification channels ----
  notifProviders: () => req('/engine/api/v1/notifications/'),
  notifCreate: (body) => req('/engine/api/v1/notifications/', { method: 'POST', body: JSON.stringify(body) }),
  notifUpdate: (id, body) => req('/engine/api/v1/notifications/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  notifDelete: (id) => req('/engine/api/v1/notifications/' + id, { method: 'DELETE' }),
  notifTest: (id) => req('/engine/api/v1/notifications/' + id + '/test', { method: 'POST' }),
  // ---- smart plugs / power control + energy metering ----
  // Sensors on a printer or in a place, from Home Assistant, the MQTT broker or an ESPHome device, and the machine the farm runs on
  sensors: () => req('/engine/api/v1/ha-sensors/overview'),
  sensorEntities: (q) => req('/engine/api/v1/ha-sensors/entities?search=' + encodeURIComponent(q || '')),
  sensorTopic: (topic) => req('/engine/api/v1/ha-sensors/mqtt-topic?topic=' + encodeURIComponent(topic)),
  testHomeAssistant: (body) => req('/engine/api/v1/smart-plugs/ha/test-connection', { method: 'POST', body: JSON.stringify(body) }),
  mqttStatus: () => req('/engine/api/v1/settings/mqtt/status'),
  // The bot that answers on Discord
  chatBot: () => req('/engine/api/v1/chat-agent/config'),
  saveChatBot: (body) => req('/engine/api/v1/chat-agent/config', { method: 'PUT', body: JSON.stringify(body) }),
  chatLinks: () => req('/engine/api/v1/chat-agent/links?all=true'),
  chatLinkCode: (access) => req('/engine/api/v1/chat-agent/link-codes', { method: 'POST', body: JSON.stringify({ access }) }),
  removeChatLink: (id) => req(`/engine/api/v1/chat-agent/links/${id}`, { method: 'DELETE' }),
  esphomeDevices: () => req('/engine/api/v1/esphome-devices/'),
  esphomeEntities: (id) => req(`/engine/api/v1/esphome-devices/${id}/entities`),
  addEsphomeDevice: (body) => req('/engine/api/v1/esphome-devices/', { method: 'POST', body: JSON.stringify(body) }),
  saveEsphomeDevice: (id, body) => req(`/engine/api/v1/esphome-devices/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removeEsphomeDevice: (id) => req(`/engine/api/v1/esphome-devices/${id}`, { method: 'DELETE' }),
  addSensor: (body, onPrinter) => req(`/engine/api/v1/${onPrinter ? 'ha-sensors' : 'location-ha-sensors'}/`, { method: 'POST', body: JSON.stringify(body) }),
  saveSensor: (s, body) => req(`/engine/api/v1/${s.printer_id != null ? 'ha-sensors' : 'location-ha-sensors'}/${s.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removeSensor: (s) => req(`/engine/api/v1/${s.printer_id != null ? 'ha-sensors' : 'location-ha-sensors'}/${s.id}`, { method: 'DELETE' }),
  addPlace: (place) => req('/engine/api/v1/inventory/locations', { method: 'POST', body: JSON.stringify(place) }),
  savePlace: (id, place) => req('/engine/api/v1/inventory/locations/' + id, { method: 'PATCH', body: JSON.stringify(place) }),
  removePlace: (id) => req('/engine/api/v1/inventory/locations/' + id, { method: 'DELETE' }),
  systemLive: () => req('/engine/api/v1/system/live'),
  systemInfo: () => req('/engine/api/v1/system/info'),
  plugByPrinter: (pid) => req('/engine/api/v1/smart-plugs/by-printer/' + pid),
  plugStatus: (id) => req('/engine/api/v1/smart-plugs/' + id + '/status'),
  plugControl: (id, action, force = false) =>
    req('/engine/api/v1/smart-plugs/' + id + '/control', { method: 'POST', body: JSON.stringify(force ? { action, force } : { action }) }),
  plugCreate: (body) => req('/engine/api/v1/smart-plugs/', { method: 'POST', body: JSON.stringify(body) }),
  plugUpdate: (id, body) => req('/engine/api/v1/smart-plugs/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  plugDelete: (id) => req('/engine/api/v1/smart-plugs/' + id, { method: 'DELETE' }),
  // ---- AMS filament backup (auto-switch to a backup spool on runout) ----
  amsBackup: (id, enabled) =>
    req('/engine/api/v1/printers/' + id + '/ams-backup?enabled=' + (enabled ? 'true' : 'false'), { method: 'POST' }),
  // ---- AMS filament drying (per AMS unit; ams_id required by the engine) ----
  dryingStart: (id, { ams_id, temp, duration, filament, rotate_tray }) =>
    req('/engine/api/v1/printers/' + id + '/drying/start?ams_id=' + ams_id + '&temp=' + temp + '&duration=' + duration +
        '&filament=' + encodeURIComponent(filament || '') + '&rotate_tray=' + (rotate_tray ? 'true' : 'false'),
      { method: 'POST' }),
  dryingStop: (id, ams_id) => req('/engine/api/v1/printers/' + id + '/drying/stop?ams_id=' + ams_id, { method: 'POST' }),
  // ---- motion / hardware control (Bambu + Klipper via gcode) ----
  xyJog: (id, x, y) => req('/engine/api/v1/printers/' + id + '/xy-jog?x=' + x + '&y=' + y, { method: 'POST' }),
  bedJog: (id, distance) => req('/engine/api/v1/printers/' + id + '/bed-jog?distance=' + distance, { method: 'POST' }),
  extruderJog: (id, distance) => req('/engine/api/v1/printers/' + id + '/extruder-jog?distance=' + distance, { method: 'POST' }),
  // hotend: rack position (addr_id) to load first on an H3C / P3C whose toolhead is empty;
  // left out, the engine uses the hotend it last saw on the toolhead or answers 409 hotend_needed.
  homeAxes: (id, axes, hotend) => req('/engine/api/v1/printers/' + id + '/home-axes?axes=' + encodeURIComponent(axes)
    + (Number.isInteger(hotend) ? '&hotend=' + hotend : ''), { method: 'POST' }),
  selectExtruder: (id, extruder) => req('/engine/api/v1/printers/' + id + '/select-extruder?extruder=' + extruder, { method: 'POST' }),
  fanSpeed: (id, fan, speed) => req('/engine/api/v1/printers/' + id + '/fan-speed?fan=' + fan + '&speed=' + speed, { method: 'POST' }),
  chamberLight: (id, on) => req('/engine/api/v1/printers/' + id + '/chamber-light?on=' + (on ? 'true' : 'false'), { method: 'POST' }),
  // Print speed mode: 1=silent, 2=standard, 3=sport, 4=ludicrous.
  printSpeed: (id, mode) => req('/engine/api/v1/printers/' + id + '/print-speed?mode=' + mode, { method: 'POST' }),
  // Re-read an AMS slot's RFID (filament reread).
  amsSlotRefresh: (id, amsId, slotId) =>
    req('/engine/api/v1/printers/' + id + '/ams/' + amsId + '/slot/' + slotId + '/refresh', { method: 'POST' }),
  // AMS filament load (tray_id: 0-15 AMS slot = ams*4+slot, 254 external) / unload.
  amsLoad: (id, trayId) =>
    req('/engine/api/v1/printers/' + id + '/ams/load?tray_id=' + encodeURIComponent(trayId), { method: 'POST' }),
  amsUnload: (id) =>
    req('/engine/api/v1/printers/' + id + '/ams/unload', { method: 'POST' }),
  // kind: 'nozzle' | 'bed' | 'chamber', engine takes ?target= as a query param.
  // For dual-nozzle machines, nozzle index 0 = right/default, 1 = left.
  // The nozzle index is sent whenever one is given, INCLUDING 0. Testing the
  // value for truthiness dropped index 0, the right nozzle, and only worked
  // because the engine happens to default to it.
  setTemp: (id, kind, target, nozzle) =>
    req('/engine/api/v1/printers/' + id + '/temperature/' + kind + '?target=' + encodeURIComponent(target) +
        (kind === 'nozzle' && nozzle != null ? '&nozzle=' + nozzle : ''), { method: 'POST' }),

  // ---- printer-page control surface -------------------------------------
  // Airduct: a two-mode toggle ('cooling' | 'heating'), not a percentage.
  // Cooling filters and cools chamber air; heating circulates and shuts the top
  // exhaust flap. P2S / H2* only; reads back on status as `airduct_mode`.
  airductMode: (id, mode) =>
    req('/engine/api/v1/printers/' + id + '/airduct-mode?mode=' + encodeURIComponent(mode), { method: 'POST' }),

  // Per-printer timelapse + live view. Live view is a privacy switch at the
  // machine: turning it off stops the printer serving video to everyone.
  setTimelapse: (id, enabled) =>
    req('/engine/api/v1/printers/' + id + '/timelapse?enabled=' + (enabled ? 'true' : 'false'), { method: 'POST' }),
  setLiveview: (id, enabled) =>
    req('/engine/api/v1/printers/' + id + '/liveview?enabled=' + (enabled ? 'true' : 'false'), { method: 'POST' }),

  // What the camera can actually do for this printer (webrtc vs snapshot). The control-plane has always been able
  // to answer this; the stream component used to find out by trying.
  cameraCapability: (id) => req('/camera/capability/' + id),

  // Every printer's named cameras (its own, the engine's external camera, and any
  // added by URL), with each one's health. Frames come one at a time through the
  // control-plane, so a tile can show a camera that is not the printer's own.
  cameras: () => req('/cameras'),
  // A still of a printer's camera: from the engine where it holds this camera, else a frame of the camera's own stream.
  cameraStillUrl: (printerId, camera, t = Date.now()) => (!camera || engineStreamFor(camera)
    ? `${base}/engine/api/v1/printers/${encodeURIComponent(printerId)}/camera/snapshot?t=${t}` : api.cameraFrameUrl(camera.stream_name, t)),
  cameraFrameUrl: (stream, t = Date.now()) => `${base}/cameras/frame.jpeg?src=${encodeURIComponent(stream)}&t=${t}`,
  // fields: { name, url, username, password } (cameraPatch in cameraChoice.js).
  addCamera: (printerId, fields) =>
    req('/cameras', { method: 'POST', body: JSON.stringify({ printer_id: Number(printerId), ...fields }) }),
  // The streams of an ONVIF camera: fields { address, username, password }, answers { streams: [{ name, url }] }.
  onvifStreams: (fields) => req('/cameras/onvif', { method: 'POST', body: JSON.stringify(fields) }),
  updateCamera: (id, patch) => req('/cameras/' + id, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteCamera: (id) => req('/cameras/' + id, { method: 'DELETE' }),
  setOwnCamera: (printerId, kind, patch) =>
    req('/cameras/printer/' + printerId + '/' + kind, { method: 'PUT', body: JSON.stringify(patch) }),

  // Objects on the current plate, and skipping some of them mid-print.
  // `reload` re-pulls the 3MF from the printer over FTP, which is slow, only
  // pass it when the cached list looks wrong.
  printObjects: (id, reload = false) =>
    req('/engine/api/v1/printers/' + id + '/print/objects' + (reload ? '?reload=true' : '')),
  // The engine wants a BARE array of ids here, not an object.
  skipObjects: (id, objectIds) =>
    req('/engine/api/v1/printers/' + id + '/print/skip-objects', {
      method: 'POST', body: JSON.stringify(objectIds)
    }),

  // AI/monitoring modules: spaghetti_detector, first_layer_inspector,
  // printing_monitor, buildplate_marker_detector, allow_skip_parts,
  // pileup_detector, clump_detector, airprint_detector, auto_recovery_step_loss.
  setPrintOption: (id, { module_name, enabled, print_halt = true, sensitivity = 'medium' }) =>
    req('/engine/api/v1/printers/' + id + '/print-options?module_name=' + encodeURIComponent(module_name) +
        '&enabled=' + (enabled ? 'true' : 'false') +
        '&print_halt=' + (print_halt ? 'true' : 'false') +
        '&sensitivity=' + encodeURIComponent(sensitivity), { method: 'POST' }),

  // Calibration routines. At least one flag must be true. These move the
  // machine for several minutes, so the UI confirms first.
  calibrate: (id, flags) =>
    req('/engine/api/v1/printers/' + id + '/calibration?' +
        Object.entries(flags).filter(([, v]) => v).map(([k]) => k + '=true').join('&'), { method: 'POST' }),

  // Write a slot's filament metadata (type, colour, temp window). Colour is
  // RRGGBBAA hex without the leading '#'.
  configureSlot: (id, amsId, trayId, cfg) =>
    req('/engine/api/v1/printers/' + id + '/slots/' + amsId + '/' + trayId + '/configure?' +
        new URLSearchParams(cfg).toString(), { method: 'POST' }),
  // Clear a slot back to "unknown filament".
  resetSlot: (id, amsId, trayId) =>
    req('/engine/api/v1/printers/' + id + '/ams/' + amsId + '/tray/' + trayId + '/reset', { method: 'POST' }),
  queue: () => req('/engine/api/v1/queue/'),
  // Filament matching: how close the loaded filament must be before a job starts.
  filamentMatchSettings: () => req('/engine/api/v1/filament-matching/settings'),
  setFilamentMatchSettings: (body) =>
    req('/engine/api/v1/filament-matching/settings', { method: 'PUT', body: JSON.stringify(body) }),
  queueUpdate: (id, body) =>
    req('/engine/api/v1/queue/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  queueDelete: (id) => req('/engine/api/v1/queue/' + id, { method: 'DELETE' }),
  queueStart: (id) => req('/engine/api/v1/queue/' + id + '/start', { method: 'POST' }),
  // Release a held job (manual_start): the farm starts it when its printer is ready. 409 when the loaded
  // filament falls short; release anyway with skipFilamentCheck.
  queueRelease: (id, skipFilamentCheck = false) =>
    req('/engine/api/v1/queue/' + id + '/start' + (skipFilamentCheck ? '?skip_filament_check=true' : ''), { method: 'POST' }),
  // Which printers could take a file, before it is queued: { library_file_id?, sliced_for_model?, nozzle_diameter?, ... }
  queueCheck: (body) => req('/engine/api/v1/queue/preflight', { method: 'POST', body: JSON.stringify(body) }),
  // The objects on a job's plate: { can_skip, kind, objects: [{ id, name, skipped }] }. skipped: this job leaves it out, or
  // for a finished print, it was skipped while it printed.
  queueObjects: (id) => req('/engine/api/v1/queue/' + id + '/objects'),
  archiveObjects: (id, plate = null) => req('/engine/api/v1/archives/' + id + '/objects' + (plate == null ? '' : '?plate_id=' + plate)),
  queuePreflight: (id) => req('/engine/api/v1/queue/' + id + '/preflight'),
  // One job: { library_file_id, printer_id | target_model, plate_id?, project_id?, quantity, manual_start? }
  queueAdd: (body) => req('/engine/api/v1/queue/', { method: 'POST', body: JSON.stringify(body) }),
  queueCancel: (id) => req('/engine/api/v1/queue/' + id + '/cancel', { method: 'POST' }),
  queueStop: (id) => req('/engine/api/v1/queue/' + id + '/stop', { method: 'POST' }),
  // Takes the jobs that ended off the list. Their prints stay in the history.
  queueClearHistory: () => req('/engine/api/v1/queue/history/clear', { method: 'POST' }),
  queueReorder: (items) =>
    req('/engine/api/v1/queue/reorder', { method: 'POST', body: JSON.stringify({ items }) }),
  // Several waiting jobs under one name.
  queueGroup: (name, item_ids) => req('/engine/api/v1/queue/batches', { method: 'POST', body: JSON.stringify({ name, item_ids }) }),
  queueGroupRename: (id, name) => req('/engine/api/v1/queue/batches/' + id, { method: 'PATCH', body: JSON.stringify({ name }) }),
  queueUngroup: (id) => req('/engine/api/v1/queue/batches/' + id + '/ungroup', { method: 'POST' }),
  // The same job sliced for different printers: the files that belong together. null when a file stands alone.
  fileGroup: (id) => req('/engine/api/v1/library/variant-groups/by-file/' + id).catch((e) => { if (e.status === 404) return null; throw e; }),
  fileGroupCreate: (ids) => req('/engine/api/v1/library/variant-groups', { method: 'POST', body: JSON.stringify({ members: ids.map((library_file_id) => ({ library_file_id })) }) }),
  fileGroupAdd: (group, library_file_id) => req('/engine/api/v1/library/variant-groups/' + group + '/members', { method: 'POST', body: JSON.stringify({ library_file_id }) }),
  // Every file, the ones in folders too.
  files: () => req('/engine/api/v1/library/files?include_root=false'),
  fileFolders: () => req('/engine/api/v1/library/folders'),
  fileUpdate: (id, body) => req('/engine/api/v1/library/files/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  filesMove: (file_ids, folder_id) => req('/engine/api/v1/library/files/move', { method: 'POST', body: JSON.stringify({ file_ids, folder_id }) }),
  folderCreate: (name) => req('/engine/api/v1/library/folders', { method: 'POST', body: JSON.stringify({ name }) }),
  fileTags: () => req('/engine/api/v1/library/tags'),
  fileTagCreate: (name) => req('/engine/api/v1/library/tags', { method: 'POST', body: JSON.stringify({ name }) }),
  /** action: add, remove or replace. */
  fileTagAssign: (file_ids, tag_ids, action) => req('/engine/api/v1/library/tags/bulk-assign', { method: 'POST', body: JSON.stringify({ file_ids, tag_ids, action }) }),
  // ---- library file preview (#17): thumbnails, 3MF plates, raw g-code ----
  fileThumbUrl: (id) => base + '/engine/api/v1/library/files/' + id + '/thumbnail',
  libraryFile: (id) => req('/engine/api/v1/library/files/' + id),
  filePlates: (id) => req('/engine/api/v1/library/files/' + id + '/plates'),
  filePlateThumbUrl: (id, idx) => base + '/engine/api/v1/library/files/' + id + '/plate-thumbnail/' + idx,
  fileGcode: (id) => req('/engine/api/v1/library/files/' + id + '/gcode'),
  fileDownloadUrl: (id) => base + '/engine/api/v1/library/files/' + id + '/download',
  spools: async () => req(await inv('/spools')),
  // Generated slicer presets from GenFilament, one per material line. `base` comes from
  // /api/instance (genfilamentApi) and is fetched directly, not through the engine.
  genfilamentPresets: async (gfBase) => {
    const res = await fetch(gfBase.replace(/\/$/, '') + '/api/presets', { credentials: 'include' });
    if (!res.ok) throw Object.assign(new Error('GenFilament unavailable (' + res.status + ')'), { status: res.status });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw new Error('GenFilament unavailable (not signed in?)');
    return res.json();
  },
  printStats: () => req('/engine/api/v1/archives/stats'),
  printLog: (limit = 25) => req('/engine/api/v1/print-log/?limit=' + limit),
  // Filtered print-log for reports (#25): {date_from,date_to,printer_id,status,limit,offset}
  printLogQuery: (params = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
    return req('/engine/api/v1/print-log/?' + q.toString());
  },
  // Every row of it, page by page.
  printLogAll: async (params = {}) => {
    const all = [];
    for (let offset = 0; ; offset += 500) {
      const d = await api.printLogQuery({ ...params, limit: 500, offset });
      const rows = Array.isArray(d) ? d : (d?.items || d?.entries || []);
      all.push(...rows);
      if (rows.length < 500) return all;
    }
  },
  engineSettings: () => req('/engine/api/v1/settings'),
  updateEngineSettings: (body) => req('/engine/api/v1/settings', { method: 'PATCH', body: JSON.stringify(body) }),
  slicerModels: () => req('/engine/api/v1/slicer/printer-models'),
  slicerPresets: (refresh = false) => req('/engine/api/v1/slicer/presets' + (refresh ? '?refresh=true' : '')),
  // The farm's printers as the Slice dialog offers them, each with its OrcaSlicer printer (control-plane).
  slicerPrinters: () => req('/slicer/printers'),
  // What each connected printer has loaded (AMS, rack, external spools), with the preset its slot is set to.
  loadedSpools: () => req('/engine/api/v1/slicer/loaded-spools'),
  // A library file's plates, and the filaments a plate uses (every project slot, positional).
  libraryPlates: (fileId) => req('/engine/api/v1/library/files/' + fileId + '/plates'),
  libraryFilaments: (fileId, plateId) =>
    req('/engine/api/v1/library/files/' + fileId + '/filament-requirements?full_slots=true' +
      (plateId ? '&plate_id=' + plateId : '')),
  // The engine's Orca Cloud pairing (device code), so it lists the same presets as the OrcaSlicer desktop.
  orcaCloudStatus: () => req('/engine/api/v1/orca-cloud/status'),
  orcaCloudStart: () => req('/engine/api/v1/orca-cloud/device/start', { method: 'POST' }),
  orcaCloudPoll: () => req('/engine/api/v1/orca-cloud/device/poll', { method: 'POST' }),
  orcaCloudLogout: () => req('/engine/api/v1/orca-cloud/logout', { method: 'POST' }),
  // The slicing service's OrcaSlicer version, the optional OrcaSlicer desktop, and
  // the key OrcaSlicer uses to send plates here as an OctoPrint print host.
  slicerInfo: () => req('/slicer/info'),
  slicerPrintHostKey: () => req('/slicer/printhost-key', { method: 'POST' }),
  slicerAddonKey: () => req('/slicer/addon-key', { method: 'POST' }),
  slicerDesktopConnect: () => req('/slicer/desktop-connect', { method: 'POST' }),
  // Open a library file in the person's OrcaSlicer desktop (B49).
  desktopOpen: (fileId, name) => req('/slicer/desktop-open', { method: 'POST', body: JSON.stringify({ file_id: fileId, name }) }),
  // The printers OpenPrintHQ Link sees at printer sites (B48): what a scan from a cloud farm cannot find.
  linkPrinters: () => req('/link/printers'),
  // Compatible process/filament preset names for a printer (control-plane join).
  compatiblePresets: (printer) => req('/slicer/compatible?printer=' + encodeURIComponent(printer)),
  // Clear/acknowledge a printer's HMS flags (like dismissing on the printer screen).
  hmsClear: (id) => req('/engine/api/v1/printers/' + id + '/hms/clear', { method: 'POST' }),
  // Take one alarm off the farm's list while the printer still reports it. It is back only as a new report.
  // The alerts a printer may clear by itself, and turning one on or off.
  autoClear: (id) => req('/engine/api/v1/printers/' + id + '/auto-clear'),
  setAutoClear: (id, body) => req('/engine/api/v1/printers/' + id + '/auto-clear', { method: 'PUT', body: JSON.stringify(body) }),
  alarmDismiss: (alarmId) => req('/engine/api/v1/alarms/' + alarmId + '/dismiss', { method: 'POST' }),
  // Acknowledge the build plate is cleared after a finished/failed/stopped print
  // (resets the printer to "Ready to print"; lets the queue start the next job).
  clearPlate: (id) => req('/engine/api/v1/printers/' + id + '/clear-plate', { method: 'POST' }),
  // Power circuits (printer_id -> circuit label) for staggered batch printing.
  circuits: () => req('/printer-circuits'),
  saveCircuits: (map) => req('/printer-circuits', { method: 'PUT', body: JSON.stringify(map) }),
  // Temperature-staggered batch printing.
  batchStart: (body) => req('/batch', { method: 'POST', body: JSON.stringify(body) }),
  batchActive: () => req('/batch/active'),
  batchAdvance: (id) => req('/batch/' + id + '/advance', { method: 'POST' }),
  batchCancel: (id) => req('/batch/' + id + '/cancel', { method: 'POST' }),
  slice: (fileId, body) =>
    req('/engine/api/v1/library/files/' + fileId + '/slice', { method: 'POST', body: JSON.stringify(body) }),
  sliceJob: (jobId) => req('/engine/api/v1/slice-jobs/' + jobId),
  // Add sliced library files (.gcode / .gcode.3mf) to the print queue as
  // unassigned items, the engine scheduler dispatches to a compatible printer.
  // `printerId` aims the items at the printer they were sliced for (the Slice dialog's choice).
  addToQueue: (fileIds, printerId = null) =>
    req('/engine/api/v1/library/files/add-to-queue', {
      method: 'POST', body: JSON.stringify(printerId != null ? { file_ids: fileIds, printer_id: printerId } : { file_ids: fileIds })
    }),
  // Multipart upload straight through the gateway to the user's engine library.
  // Presign a single object operation, and ask both indexes to re-read the
  // bucket afterwards. Named here so callers other than uploadFile (the model
  // library) can use the same path rather than re-deriving it.
  presign: (body) => req('/storage/presign', { method: 'POST', body: JSON.stringify(body) }),
  rescan: () => req('/storage/rescan', { method: 'POST' }),

  /**
   * Upload straight to the tenant's object store using a presigned URL, so the
   * bytes go browser -> store and never through the control-plane. The engine
   * sees the result through its mounted library folder, so nothing copies it
   * afterwards either.
   *
   * Falls back to the multipart path when object storage is not configured,
   * which is any deployment without the store, so self-hosting keeps working.
   */
  async uploadFile(file, onProgress) {
    let signed = null;
    try {
      signed = await req('/storage/presign', {
        method: 'POST',
        body: JSON.stringify({ method: 'PUT', key: `uploads/${file.name}` })
      });
    } catch (e) {
      // 503 means no object storage here. Anything else is a real failure and
      // should not be papered over by silently falling back.
      if (e.status !== 503) throw e;
    }

    if (signed?.url) {
      await putWithProgress(signed.url, file, onProgress);
      // The store was written directly, so the engine has not been told. Never
      // fatal: the object is safely stored either way and the next scan finds it.
      await req('/storage/rescan', { method: 'POST' }).catch(() => {});
      return { key: signed.key, bucket: signed.bucket, direct: true };
    }

    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(base + '/engine/api/v1/library/files', {
      method: 'POST', body: fd, credentials: 'include'
    });
    if (!res.ok) {
      let d; try { d = await res.json(); } catch { d = { error: res.statusText }; }
      throw Object.assign(new Error(d.error || d.detail || 'upload failed'), { status: res.status });
    }
    return res.json().catch(() => ({}));
  }
};

/**
 * PUT a file to a presigned URL.
 *
 * XHR rather than fetch because fetch still cannot report upload progress in
 * any shipping browser, and these are model files large enough that a silent
 * progress-free wait reads as a hang.
 *
 * No credentials and no extra headers: the signature covers the request, and
 * sending a header the signature does not include is rejected by the store.
 */
export function putWithProgress(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
    }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300)
      ? resolve()
      : reject(Object.assign(new Error(`upload rejected by the object store (${xhr.status})`), { status: xhr.status }));
    xhr.onerror = () => reject(new Error('network error uploading to the object store'));
    xhr.send(file);
  });
}
