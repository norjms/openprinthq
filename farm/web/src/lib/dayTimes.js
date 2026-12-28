// Times of day in the farm's settings: when electricity has another price, and when no job starts. The engine keeps
// both as text that names the time zone they are meant in.
// SPDX-License-Identifier: AGPL-3.0-or-later
const read = (raw) => { try { const d = JSON.parse(raw || '{}'); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || '';

/** The settings for the page, or null from an engine that doesn't have them yet. */
export function readTimes(s) {
  if (!s || s.queue_no_new_jobs === undefined) return null;
  const p = read(s.energy_price_times), q = read(s.queue_no_new_jobs);
  return {
    zone: p.tz || q.tz || browserZone(),
    byTime: s.energy_price_source === 'times',
    // Turning the times off goes back to what was in use: a Home Assistant sensor stays one.
    otherSource: s.energy_price_source && s.energy_price_source !== 'times' ? s.energy_price_source : 'fixed',
    slots: (Array.isArray(p.slots) ? p.slots : []).map((x) => ({ from: x.from, to: x.to, price: String(x.price) })),
    quiet: { on: !!q.on, from: q.from || '22:00', to: q.to || '07:00' }
  };
}

/** What is wrong with the prices, in words, or '' when they can be saved. */
export function priceFault(slots) {
  for (const x of slots) {
    if (!x.from || !x.to) return 'Give each time a start and an end.';
    if (x.from === x.to) return 'A time needs a start and an end that differ.';
    const v = parseFloat(x.price);
    if (!Number.isFinite(v) || v < 0) return 'Give each time a price.';
  }
  return '';
}

export const priceSettings = (byTime, slots, zone = browserZone(), otherSource = 'fixed') => ({
  energy_price_source: byTime && slots.length ? 'times' : otherSource,
  energy_price_times: JSON.stringify({ tz: zone, slots: slots.map((x) => ({ from: x.from, to: x.to, price: parseFloat(x.price) })) })
});

export const quietSettings = (q, zone = browserZone()) => ({
  queue_no_new_jobs: JSON.stringify({ on: q.on, from: q.from, to: q.to, tz: zone })
});
