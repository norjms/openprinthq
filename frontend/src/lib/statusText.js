// SPDX-License-Identifier: AGPL-3.0-or-later
// Status values from the print engine and the stores are stored as they come ("cancelled"). The hub's text is
// US English, so they are shown spelled that way; the stored value itself never changes.
export function statusText(s) {
  return String(s ?? '').replace(/\b([Cc])ancell(ed|ing)\b/g, '$1ancel$2');
}
