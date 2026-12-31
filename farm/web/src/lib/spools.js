// The Filament page's spools: what a row holds, how it is found and sorted, prices per maker and material, and the CSV file.
// SPDX-License-Identifier: AGPL-3.0-or-later
import Papa from 'papaparse';

const low = (v) => String(v ?? '').toLowerCase();
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The engine's spools (either inventory's shape) as rows. */
export function spoolRows(d) {
  const list = Array.isArray(d) ? d : d?.spools || d?.items || d?.results || [];
  return list.map((s) => {
    const total = num(s.label_weight ?? s.total_weight);
    const used = num(s.weight_used);
    const left = num(s.remaining_weight ?? s.remaining_grams ?? s.weight_remaining) ?? (total != null && used != null ? Math.max(0, total - used) : null);
    // Colors come as RRGGBBAA; the alpha is dropped so the dot is always solid.
    const raw = String(s.rgba || s.color_hex || s.color || '').replace(/^#/, '');
    const cpk = num(s.cost_per_kg);
    const brand = s.brand || '', material = s.material || s.filament_type || '', subtype = s.subtype || '';
    return {
      id: s.id ?? s.spool_id, raw: s, brand, material, subtype,
      name: [brand, material, subtype].filter(Boolean).join(' ') || s.slicer_filament_name || s.name || 'Spool',
      colorName: s.color_name_is_synthesized ? '' : s.color_name || '', color: raw ? '#' + raw.slice(0, 6) : '',
      total, remaining: left == null ? null : Math.round(left), pct: left != null && total ? Math.max(0, Math.min(100, Math.round((left / total) * 100))) : null,
      tare: num(s.core_weight), costPerKg: cpk, value: cpk != null && left != null ? (cpk * left) / 1000 : null,
      location: s.storage_location ?? s.location ?? '', note: s.note || '', archived: !!s.archived_at,
      dried: s.last_dried_at || null, driedTemp: s.last_dried_temp || null, driedHours: s.last_dried_hours || null, lastUsed: s.last_used || null,
      // The slicer preset a spool is linked to (GenFilament presets are "P" and 7 hex digits).
      presetId: s.slicer_filament || '', presetName: s.slicer_filament ? s.slicer_filament_name || '' : ''
    };
  });
}

/** What the columns sort by (queueTable.js, sortRows). */
export const SPOOL_SORTS = {
  spool: (s) => low(s.name), color: (s) => low(s.colorName), material: (s) => low(s.material), left: (s) => s.remaining,
  location: (s) => low(s.location), dried: (s) => s.dried, price: (s) => s.costPerKg, value: (s) => s.value
};

/** Rows that hold every word, of this material and maker. */
export function findSpools(rows, { q = '', material = '', brand = '' } = {}) {
  const words = low(q).split(/\s+/).filter(Boolean);
  return rows.filter((s) => {
    if (material && s.material !== material) return false;
    if (brand && s.brand !== brand) return false;
    if (!words.length) return true;
    const hay = low([s.name, s.colorName, s.location, s.note, s.presetName, '#' + s.id].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** Empty: nothing left on it. limit in grams. */
export const isEmpty = (s, limit = 0) => s.remaining != null && s.remaining <= limit;

/** "today", "yesterday", "12 days ago", "3 months ago". The engine's times have no zone and are UTC. */
export function ago(iso, now = Date.now()) {
  if (!iso) return '';
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + 'Z');
  if (!Number.isFinite(t)) return '';
  const d = Math.max(0, Math.floor((now - t) / 86400000));
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  const m = Math.round(d / 30.4);
  return m < 24 ? `${m} months ago` : `${Math.round(d / 365)} years ago`;
}

/** What to send for a spool put on the scale with its reel. Null when the number can't be right. */
export function weighed(s, gross, tare = s.tare ?? 250) {
  const g = num(gross), t = num(tare);
  if (g == null || t == null || g < 0 || t < 0) return null;
  const left = Math.max(0, g - t);
  return { left, light: g < t, over: s.total != null && left > s.total * 1.05 };
}

/** Prices by maker and material, with the spools each one is for: price is null when nobody gave one, and mixed when they differ. */
export function priceGroups(rows) {
  const by = new Map();
  for (const s of rows) {
    const k = low(s.brand) + '|' + low(s.material);
    if (!by.has(k)) by.set(k, { key: k, brand: s.brand, material: s.material, ids: [], prices: new Set(), grams: 0 });
    const g = by.get(k);
    g.ids.push(s.id); g.grams += s.remaining || 0;
    if (s.costPerKg != null) g.prices.add(s.costPerKg);
  }
  return [...by.values()].map(({ prices, ...g }) => ({ ...g, price: prices.size === 1 ? [...prices][0] : null, mixed: prices.size > 1, some: prices.size > 0 }))
    .sort((a, b) => low(a.brand).localeCompare(low(b.brand)) || low(a.material).localeCompare(low(b.material)));
}
/** The price a new spool of this maker and material most likely has: what its newest one costs. */
export function usualPrice(rows, brand, material) {
  const hit = rows.filter((s) => low(s.brand) === low(brand).trim() && low(s.material) === low(material).trim() && s.costPerKg != null);
  return hit.sort((a, b) => b.id - a.id)[0]?.costPerKg ?? null;
}

// ---- CSV: the engine's own columns, so a file made here also reads in there ----
export const CSV_COLUMNS = ['id', 'material', 'brand', 'subtype', 'color_name', 'rgba', 'label_weight', 'core_weight', 'weight_used', 'remaining', 'cost_per_kg', 'storage_location', 'last_dried_at', 'note'];
export function toCsv(rows) {
  const data = rows.map((s) => [s.id, s.material, s.brand, s.subtype, s.colorName, (s.color || '').slice(1).toUpperCase(), s.total ?? '', s.tare ?? '', s.total != null && s.remaining != null ? Math.max(0, s.total - s.remaining) : '', s.remaining ?? '', s.costPerKg ?? '', s.location, s.dried || '', s.note]);
  // escapeFormulae: a cell that starts like a formula is text to a spreadsheet.
  return Papa.unparse({ fields: CSV_COLUMNS, data }, { escapeFormulae: true });
}

const HEAD = { color: 'rgba', color_hex: 'rgba', hex: 'rgba', colour: 'rgba', colour_name: 'color_name', vendor: 'brand', manufacturer: 'brand', maker: 'brand', type: 'material', weight: 'label_weight', net_weight: 'label_weight', tare: 'core_weight', spool_weight: 'core_weight', price_per_kg: 'cost_per_kg', location: 'storage_location', comment: 'note', notes: 'note', remaining_weight: 'remaining' };
// "Export My Spools (CSV)" from 3dfilamentprofiles.com: "color" is the name there and "rgb" the code, with several codes for a
// spool of several colors. It says what a spool cost, not what it held when it was new.
const PROFILES = { material_type: 'subtype', color: 'color_name', rgb: 'rgba', remaining_grams: 'remaining', spool_empty_spool_weight: 'core_weight', spool_purchase_price: 'paid' };
const cell = (v) => String(v ?? '').trim().replace(/^'(?=[=+\-@\t\r])/, '');
/** A CSV file read: { rows: [{ line, spool, name, error }], error }. Nothing is sent. Every row makes a new spool. */
export function fromCsv(text) {
  const clean = String(text).replace(/^\uFEFF/, ''), first = low(clean.split(/\r?\n/, 1)[0]);
  const profiles = /\brgb\b/.test(first) && /\bmaterial_type\b/.test(first);
  const names = profiles ? { ...HEAD, ...PROFILES } : HEAD;
  const out = Papa.parse(clean, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => { const k = low(h).trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); return names[k] || k; } });
  if (!(out.meta.fields || []).includes('material')) return { rows: [], error: 'The file needs a column named "material".' };
  if (out.data.length > 2000) return { rows: [], error: 'The file has more than 2,000 spools. Split it in parts.' };
  return { error: null, rows: out.data.map((r, i) => {
    const spool = {}, bad = [];
    const txt = (k, max) => { const v = cell(r[k]); if (v.length > max) bad.push(`${k} is too long`); else if (v) spool[k] = v; };
    const n = (k, lo, hi, whole) => {
      const v = cell(r[k]).replace(',', '.');
      if (!v) return null;
      const x = Number(v);
      if (!Number.isFinite(x) || x < lo || x > hi) { bad.push(`${k.replace(/_/g, ' ')} "${v}" isn't a number that fits`); return null; }
      return (spool[k] = whole ? Math.round(x) : x);
    };
    txt('material', 64); txt('brand', 128); txt('subtype', 64); txt('color_name', 64); txt('storage_location', 255); txt('note', 1000);
    if (!spool.material) bad.push('no material');
    const hex = (profiles ? cell(r.rgba).split(',').map((c) => c.trim()).find((c) => /^#?[0-9a-f]{6}$/i.test(c)) || '' : cell(r.rgba)).replace(/^#/, '').toUpperCase();
    if (hex) { if (/^([0-9A-F]{6}|[0-9A-F]{8})$/.test(hex)) spool.rgba = hex.slice(0, 6) + 'FF'; else bad.push(`color "${hex}" isn't a code like 1F9D55`); }
    n('label_weight', 1, 100000, true); n('core_weight', 0, 10000, true); n('cost_per_kg', 0, 1000000);
    // More left than a usual spool holds: a larger one.
    if (profiles && Number(cell(r.remaining)) > 1000) spool.label_weight = Math.round(Number(cell(r.remaining)));
    const total = spool.label_weight ?? 1000;
    if (profiles) { const paid = n('paid', 0, 1000000); delete spool.paid; if (paid) spool.cost_per_kg = Math.round((paid / total) * 100000) / 100; }
    n('weight_used', 0, 100000);
    if (spool.weight_used == null) { const left = n('remaining', 0, 100000); delete spool.remaining; if (left != null) spool.weight_used = Math.max(0, total - left); }
    if (spool.weight_used > total) bad.push('more is used than the spool held');
    // The engine sets this one afterwards (SpoolImport.svelte).
    let dried = cell(r.last_dried_at).slice(0, 19).replace(' ', 'T');
    if (dried && !/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?)?$/.test(dried)) { bad.push(`last dried "${cell(r.last_dried_at).slice(0, 19)}" isn't a date like 2026-12-31`); dried = ''; }
    return { line: i + 2, spool, ...(dried ? { dried: dried.length === 10 ? dried + 'T12:00:00' : dried } : {}), name: [spool.brand, spool.material, spool.subtype, spool.color_name].filter(Boolean).join(' ') || `Line ${i + 2}`, error: bad.join(', ') };
  }) };
}

/** Why something about a spool did not work, as a sentence. A list of errors holds Spoolman's own answer as an object. */
export function whyNot(d) {
  if (d == null || typeof d === 'string') return d || '';
  if (Array.isArray(d)) return d.map((x) => whyNot(x?.msg ?? x)).filter(Boolean).join('; ');
  let said = d.upstream_body;
  try { said = JSON.parse(said); } catch { /* it isn't JSON */ }
  if (said && typeof said === 'object') said = whyNot(said.message ?? said.detail);
  if (/^\s*</.test(said)) said = '';    // a proxy's page
  return [d.message ?? d.detail ?? d.msg, said].map((x) => String(x || '').trim().replace(/\.$/, '')).filter(Boolean).join(': ').slice(0, 300);
}

/** What came of adding n spools: { spools, text, bad }. The engine answers an object when only some could be made. */
export function added(made, n) {
  const spools = Array.isArray(made) ? made : made?.created || made?.spools || (made ? [made] : []);
  const few = Array.isArray(made?.created) && spools.length < n;
  return { spools, bad: few, text: few ? `Added ${spools.length} of ${n} spools. Add the other ${n - spools.length} again.` : n > 1 ? `Added ${n} spools.` : 'Added the spool.' };
}

// ---- the form: one spool, a new one, or several at once ----
export const emptyForm = () => ({ material: '', subtype: '', brand: '', color_name: '', color: '', label_weight: '', core_weight: '', left: '', cost_per_kg: '', storage_location: '', note: '', dried: '' });
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
export const formOf = (s) => ({ material: s.material, subtype: s.subtype, brand: s.brand, color_name: s.colorName, color: s.color, label_weight: s.total ?? '', core_weight: s.tare ?? '',
  left: s.remaining ?? '', cost_per_kg: s.costPerKg ?? '', storage_location: s.location, note: s.note, dried: day(s.dried) });
export const rgba = (hex) => String(hex || '').replace('#', '').slice(0, 6).toUpperCase().padEnd(6, '0') + 'FF';

/** What changed between two forms, as the engine takes it. In a new spool or for several, an empty field says nothing.
 *  An emptied price goes off the spool.
 *  total: what the spool held, when the form doesn't say. */
export function changes(f, was = emptyForm(), total = null) {
  const out = {}, diff = (k) => String(f[k] ?? '').trim() !== String(was[k] ?? '').trim();
  for (const k of ['material', 'subtype', 'brand', 'color_name', 'storage_location', 'note']) if (diff(k)) out[k] = String(f[k]).trim();
  if (out.material === '') delete out.material;
  if (diff('color') && f.color) out.rgba = rgba(f.color);
  for (const k of ['label_weight', 'core_weight']) if (diff(k) && num(f[k]) != null) out[k] = Math.round(num(f[k]));
  if (diff('cost_per_kg')) out.cost_per_kg = num(f.cost_per_kg);
  if (diff('left') && num(f.left) != null) {
    const all = out.label_weight ?? num(f.label_weight) ?? total;
    if (all != null) out.weight_used = Math.max(0, all - num(f.left));
  }
  if (diff('dried')) out.last_dried_at = f.dried ? `${f.dried}T12:00:00` : null;
  return out;
}
