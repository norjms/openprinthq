// OpenPrintHQ, connection choices for the Add a printer form.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pure helpers so the mapping can be tested without the page.

// The port each transport actually listens on. `printers.moonraker_port` is the
// generic external-host port for every non-Bambu vendor and its column default
// is 7125 (Klipper), so a form that doesn't show a port field must still send
// the vendor's own default. Without this a PrusaLink printer is created on
// 7125, the engine polls a dead port, and the printer reads offline forever.
// Mirrors control-plane/src/routing.js PROFILES.
export const VENDOR_PORT = {
  klipper: 7125, octoprint: 80, prusalink: 80, duet: 80,
  flashforge: 8899, mks: 8080, snapmaker: 8080
};

// Catalog comm-mechanism -> our connection vendor key. Covers the whole OrcaSlicer set.
export const MECH_TO_VENDOR = {
  bambu_mqtt: 'bambu', moonraker: 'klipper', creality_ws: 'klipper',
  octoprint: 'octoprint', repetier: 'octoprint', esp3d: 'octoprint',
  elegoo_sdcp: 'octoprint', marlin_serial: 'octoprint',
  prusalink: 'prusa', duet_rrf: 'duet', flashforge_tcp: 'flashforge', mks_tcp: 'mks'
};

// Which connection a catalog row gets. Snapmaker's A-series, Artisan and J1
// speak Snapmaker's own LAN API, but the U1 is a Klipper printer (Moonraker),
// so the catalog's mechanism wins whenever it says Klipper. (2026-11-30: a U1
// was added on the Snapmaker 2.0 API on port 8080 and never connected.)
export function vendorForRow(r) {
  const viaMech = MECH_TO_VENDOR[r?.mechanism_key];
  if (r?.vendor === 'Snapmaker' && viaMech !== 'klipper') return 'snapmaker';
  return viaMech || 'octoprint';
}

// The vendor (form) for a connection type the engine's probe suggests.
// Vendor keys and connection types differ only for PrusaLink.
export function vendorForConnectionType(vendors, ct) {
  return (vendors || []).find((v) => v.ct === ct) || null;
}

// Whether to check the printer answers before saving it. Bambu has its own
// MQTT pre-flight in the engine; connector-routed printers aren't reachable
// from the engine until their route exists.
export function shouldProbe(ct, { siteConnectorId, skip } = {}) {
  return !!ct && ct !== 'bambu' && !siteConnectorId && !skip;
}
