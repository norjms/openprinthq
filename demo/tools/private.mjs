// What must never be in the demo's files: addresses inside a home or a container network, keys and tokens, people.
// Used when the snapshot is made, when the site is built and in the tests.
// SPDX-License-Identifier: AGPL-3.0-or-later
// An address has four numbers: a longer row of them is something else, such as the table of bytes a library carries.
const RULES = [
  ['an address on a private network', /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}(?:\.\d{1,3})?\b(?!\.\d)/g, /^10\.\d+\.\d+$/],
  ['the recording computer', /127\.0\.0\.1[:/]\S{0,40}|\/home\/user\S{0,30}|\/root\/\S{0,30}/g],
  ['a name on a home network', /\b[\w-]+(?:\.[\w-]+)*\.(?:lan|internal|home\.arpa)\b(?!\w)/gi],
  ['a private domain', /\b[\w.-]*(?:nnlink|artisanprints|artisan-?hub)[\w.-]*/gi],
  ['a farm or hub key', /\b(?:ophqk_|ophq_[0-9a-f]{16}|ahk_|aht_|shpat_|whsec_|ghp_|github_pat_|xox[bp]-|sk-ant-)[\w-]{6,}/g],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['a signed token', /\beyJ[\w-]{16,}\.[\w-]{16,}\.[\w-]{10,}/g],
  ['an email address', /\b[\w.+-]+@(?![\w.-]*\.example\b)(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi],
  ['a printer serial number', /\b(?:0[0-9][A-Z][0-9A-F]{12}|[0-9]{2}[A-Z][0-9A-Z]{9}\d{3})\b/g]
];
/** pdf.js is somebody else's published library, and its packed character tables look like addresses: files not to look in. */
export const LIBRARY = /\/pdf\.worker\.min\.[\w-]+\.mjs$/;
/** Every suspicious piece of a text: "what it is: the piece (its surroundings)". `allow` lists exact pieces that are fine. */
export function findPrivate(text, allow = []) {
  const out = [];
  for (const [what, re, not] of RULES) for (const m of text.matchAll(re)) {
    if (allow.includes(m[0]) || not?.test(m[0])) continue;
    out.push(`${what}: ${m[0].slice(0, 80)}   ...${text.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' ')}...`);
  }
  return [...new Set(out)];
}
