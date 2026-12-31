// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a Bambu printer's page has to warn that the printer will
// ignore moves, temperature changes and prints sent from the hub.
//
// A Bambu printer with Developer Mode off verifies every control command and
// drops an unsigned one (HMS 0500-0500-0001-0007), while the engine's endpoint
// still answers 200, so without a warning a jog just looks like nothing
// happened. The engine signs those commands itself when it can (the OBN
// signer) and then reports signed_control: true; the printer accepts them and
// Developer Mode does not matter. The warning is only for a printer whose
// commands can't be signed. An engine too old to report signed_control is
// treated as unable to sign, which is what it was.

export function bambuIgnoresControl(status, isBambu = true) {
  if (!isBambu || !status) return false;
  return status.developer_mode === false && status.signed_control !== true;
}

export const UNSIGNED_CONTROL_NOTE =
  "This printer is not in Developer Mode and the hub can't sign commands for it, so it ignores Pause, " +
  "Stop, moves, temperature changes and prints sent from here. To allow them, turn on LAN Only Mode " +
  "and Developer Mode in the printer's own network settings, then restart it. LAN Only Mode " +
  "turns off Bambu's cloud for that printer.";
