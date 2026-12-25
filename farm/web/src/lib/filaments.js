// What the Filaments page works out for itself, kept apart so it can be tested.
// SPDX-License-Identifier: AGPL-3.0-or-later

/** "Bambu Lab H2C" as the page's tabs show it. */
export const short = (model) => String(model).replace(/^(Bambu Lab|Original Prusa|Prusa|Snapmaker|Creality|Voron|Elegoo|Anycubic|Qidi)\s+/i, '');

/** What the slicers write in front of "@": the maker once, then the name. */
export function fullName(vendor, name) {
  const v = String(vendor || '').trim(), n = String(name || '').trim();
  return !v || n.toLowerCase().startsWith(v.toLowerCase() + ' ') ? n : `${v} ${n}`;
}

/** A form to fill in, from a saved filament, one read from a file, or nothing. */
export function newForm(f = {}) {
  return {
    id: f.id ?? null, vendor: f.vendor || '', name: f.name || f.line || '', type: f.type || (f.id || f.line ? '' : 'PLA'), base: f.base || '',
    support: !!f.support, to_bambu: f.to_bambu !== false, settings: clone(f.settings), printers: Object.fromEntries(Object.entries(f.printers || {}).map(([m, s]) => [m, clone(s)])),
    source: f.source || null
  };
}
const clone = (s) => ({ ...(s || {}), hf: { ...(s?.hf || {}) } });

/** The value typed for one setting: at = a printer's model, or '' for all; hf = the high-flow nozzles' own. */
export function valueOf(form, at, key, hf = false) {
  const s = at ? form.printers[at] : form.settings;
  return (hf ? s?.hf?.[key] : s?.[key]) ?? '';
}
export function setValue(form, at, key, value, hf = false) {
  if (at && !form.printers[at]) form.printers[at] = { hf: {} };
  const s = at ? form.printers[at] : form.settings;
  if (!s.hf) s.hf = {};
  const into = hf ? s.hf : s;
  if (value === '' || value === null || value === undefined) delete into[key]; else into[key] = String(value);
}

/** How many settings a printer has of its own. */
export const ownCount = (s) => (s ? Object.keys(s).filter((k) => k !== 'hf').length + Object.keys(s.hf || {}).length : 0);

/** What an empty box stands for: the filament's value for all printers, else the slicer's own for that printer. */
export function placeholder(form, defaults, at, key, hf = false) {
  const base = (model) => { const d = defaults?.models?.[model]?.settings; return d ? (hf ? d.hf?.[key] ?? d[key] : d[key]) : undefined; };
  const all = form.settings;
  if (at) {
    if (hf) return form.printers[at]?.[key] ?? all.hf?.[key] ?? all[key] ?? base(at) ?? '';
    return all[key] ?? base(at) ?? '';
  }
  if (hf && all[key] !== undefined) return all[key];
  const seen = new Set(Object.keys(defaults?.models || {}).map(base).filter((v) => v !== undefined));
  if (seen.size === 1) return [...seen][0];
  return seen.size ? 'varies' : '';
}

/** What is sent when it is saved. */
export function body(form) {
  const tidy = (s) => { const { hf, ...rest } = s || {}; return Object.keys(hf || {}).length ? { ...rest, hf } : rest; };
  return {
    vendor: form.vendor, name: form.name, type: form.type, base: form.base || null, support: form.support, to_bambu: form.to_bambu, source: form.source,
    settings: tidy(form.settings), printers: Object.fromEntries(Object.entries(form.printers).map(([m, s]) => [m, tidy(s)]).filter(([, s]) => ownCount(s)))
  };
}

/** One line about where a filament is on printer screens. */
export function onScreens(f, bambu, signedIn) {
  if (!bambu.length) return { tone: 'off', text: 'No Bambu printers' };
  if (!f.to_bambu) return { tone: 'off', text: 'Not sent' };
  if (!signedIn) return { tone: 'warn', text: 'Bambu sign-in needed' };
  const rows = bambu.map((m) => f.bambu?.[m]);
  const on = rows.filter((r) => r?.state === 'on' || r?.state === 'theirs').length;
  if (rows.some((r) => r?.state === 'failed')) return { tone: 'warn', text: `${on} of ${bambu.length} printer types` };
  if (on < bambu.length) return { tone: 'live', text: 'Sending' };
  return { tone: 'ok', text: bambu.length === 1 ? short(bambu[0]) : `All ${bambu.length} printer types` };
}

const COMMON = new Set(['pla', 'petg', 'abs', 'asa', 'tpu', 'pc', 'pa', 'filament']);
/** Does this list entry match what was typed? Every word has to be somewhere in it. */
export function matches(f, q) {
  const t = `${f.vendor} ${f.name} ${f.type}`.toLowerCase();
  return String(q || '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => (COMMON.has(w) ? new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(t) : t.includes(w)));
}
