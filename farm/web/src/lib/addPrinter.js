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

// These have a network connection of their own that the farm cannot use yet. They are in the list because OrcaSlicer
// has them; without Klipper's Moonraker on them, which their makers don't ship, they would sit there as Offline.
const OWN_LINK = /\b(elegoo centauri|anycubic kobra (2 (plus|pro|max)|3|s1|x)\b)/i;
export const noLinkYet = (row) => (OWN_LINK.test(String(row?.model || ''))
  ? `The farm can't use the network connection of the ${row.model} yet. It can be added only if Moonraker runs on it, which takes firmware from somebody other than its maker.`
  : '');

// What OpenPrintHQ has been used with on real printers: Bambu Lab, a Prusa MK4S through PrusaLink and a Snapmaker U1
// through Klipper. Everything else was tried against stand-ins at most and is marked, also where the connection is the
// same as the U1's. Take a brand off here once somebody has run a real printer of it. The guide has the same list
// (docs/guide-add-printer.md), and so has the hub for the apps (backend/app/routers/mobile_setup.py).
export const NOT_TESTED = 'not tested yet';
const U1 = /\bU1\b/i;
export function notTested(ct, words = '') {
  if (ct === 'bambu' || ct === 'prusalink') return false;
  return !(ct === 'klipper' && U1.test(words || ''));
}
export function rowNotTested(row) {
  const v = vendorForRow(row);
  return notTested(v === 'prusa' ? 'prusalink' : v, `${row?.vendor || ''} ${row?.model || ''}`);
}
// The manufacturers of a list of catalog rows of which no model was tried.
export function makersNotTested(rows, label = (v) => v) {
  const tried = new Set((rows || []).filter((r) => !rowNotTested(r)).map((r) => label(r.vendor)));
  return new Set((rows || []).map((r) => label(r.vendor)).filter((m) => !tried.has(m)));
}
// The line on the form. `model` is what the person picked or typed.
export function notTestedNote(ct, model, name) {
  if (!notTested(ct, model)) return '';
  const care = 'Compare the temperatures with the printer\'s own screen, and stay beside it for the first print.';
  return ct === 'klipper' && !model
    ? `Of the Klipper printers, only the Snapmaker U1 has been tried. The others are not tested yet. ${care}`
    : `Not tested yet: nobody has run OpenPrintHQ with a real ${model || name} printer so far. ${care}`;
}

// Where the key or password for each connection is, said on the form.
export const KEY_HELP = {
  prusalink: 'On the printer: Settings, Network, PrusaLink. The password there goes here.',
  octoprint: 'In OctoPrint: Settings, Application Keys, or your own key under your name, User Settings.',
  klipper: 'Only if Moonraker asks for one: it is in Mainsail or Fluidd under Settings, or in moonraker.conf.',
  duet: 'Only if the Duet has one (M551 in its config.g). Without it leave this empty.',
  snapmaker: 'Leave this empty and tap Allow on the printer\'s screen when it asks.'
};

// The check found the printer, and it turned the key away (or asks for one).
export function keyProblem(ct, typed) {
  const word = ct === 'prusalink' || ct === 'duet' ? 'password' : 'API key';
  return typed
    ? `The printer answers, but it doesn't accept this ${word}. ${KEY_HELP[ct] || ''}`.trim()
    : `The printer answers, but it asks for ${word === 'password' ? 'a password' : 'an API key'}. ${KEY_HELP[ct] || ''}`.trim();
}

// Why a Bambu Lab printer was not added, and whether adding it all the same makes sense.
export function bambuProblem(detail) {
  const d = detail?.detail || {};
  if (d.code === 'printer_says_nothing') {
    return { text: 'The printer takes the access code, but sends nothing for this serial number. Compare it with the one on the printer: Settings, Device info.', anyway: true };
  }
  if (d.code !== 'printer_connection_failed') return null;
  return d.reason === 'auth_rejected'
    ? { text: 'The printer turned the access code away. It is on the printer under Settings, Network (or LAN only), and changes when someone makes a new one there.', anyway: false }
    : { text: 'The printer didn\'t answer. Check that it is on, that the address is right, and that nothing keeps this farm from its network.', anyway: true };
}

// The vendor (form) for a connection type the engine's probe suggests.
// Vendor keys and connection types differ only for PrusaLink.
export function vendorForConnectionType(vendors, ct) {
  return (vendors || []).find((v) => v.ct === ct) || null;
}

// Whether to check the printer answers before saving it. Bambu has its own
// MQTT pre-flight in the engine.
export function shouldProbe(ct, { skip } = {}) {
  return !!ct && ct !== 'bambu' && !skip;
}
