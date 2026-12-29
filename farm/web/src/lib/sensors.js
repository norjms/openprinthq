// The farm's sensors: how a reading and its alert are written, and what the form sends to the engine.
// SPDX-License-Identifier: AGPL-3.0-or-later

const OPEN = new Set(['door', 'garage_door', 'opening', 'window']);
const WORDS = { moisture: ['Wet', 'Dry'], motion: ['Motion', 'No motion'], occupancy: ['Occupied', 'Free'], smoke: ['Smoke', 'No smoke'], problem: ['Problem', 'OK'] };

/** What on and off mean for this sensor. A topic on the broker doesn't say what kind it is, so there it is On and Off. */
export const words = (s) => (OPEN.has(s?.device_class) ? ['Open', 'Closed'] : WORDS[s?.device_class] || ['On', 'Off']);

/** A sensor's reading as people read it. */
export function reading(s) {
  if (s.state == null || !s.reachable) return s.state == null ? 'No reading yet' : 'Not answering';
  if (s.kind === 'numeric') return s.value == null ? s.state : `${Number(s.value.toFixed(1))}${s.unit ? (s.unit === '%' || s.unit.startsWith('°') ? '' : ' ') + s.unit : ''}`;
  const [on, off] = words(s);
  return s.state === 'on' ? on : s.state === 'off' ? off : s.state;
}

/** When it alerts, in words; '' when it doesn't. */
export function alertText(s) {
  if (s.alert_state) return `Alert when ${words(s)[s.alert_state === 'on' ? 0 : 1].toLowerCase()}`;
  const above = s.alert_above != null ? `above ${s.alert_above}` : '', below = s.alert_below != null ? `below ${s.alert_below}` : '';
  return above || below ? `Alert ${[below, above].filter(Boolean).join(' or ')}` : '';
}

/** Where it is read, without the engine's spelling of it. */
export const SOURCES = { ha: 'Home Assistant', esphome: 'ESPHome', mqtt: 'MQTT' };
export function source(entity) {
  const id = String(entity || ''), esphome = /^esphome:(\d+)#(.+)$/.exec(id);
  if (esphome) return { from: 'esphome', device: Number(esphome[1]), entity: id, name: esphome[2] };
  if (!id.startsWith('mqtt:')) return { from: 'ha', entity: id };
  const [topic, path = ''] = id.slice(5).split('#');
  return { from: 'mqtt', topic, path };
}
export const entityOf = (f) => (f.from === 'mqtt' ? `mqtt:${f.topic.trim()}${f.path ? '#' + f.path : ''}` : f.entity);

/** The sensors in groups: each printer with some, then each place, by name. */
export function grouped(rows, printers, places) {
  const name = (list, id) => list.find((x) => x.id === id)?.name;
  const out = new Map();
  for (const s of rows) {
    const printer = s.printer_id != null, id = printer ? s.printer_id : s.location_id, key = (printer ? 'p' : 'l') + id;
    if (!out.has(key)) out.set(key, { key, printer, id, name: name(printer ? printers : places, id) || (printer ? 'A printer' : 'A place'), rows: [] });
    out.get(key).rows.push(s);
  }
  return [...out.values()].sort((a, b) => b.printer - a.printer || a.name.localeCompare(b.name));
}

const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/** What the engine gets for the form: only the fields of its kind, and holding prints only for a printer. */
export function body(f) {
  const numeric = f.kind === 'numeric', b = { name: f.name.trim(), entity_id: entityOf(f), kind: f.kind, device_class: f.device_class || null,
    unit: numeric ? f.unit?.trim() || null : null, alert_state: numeric ? null : f.alert_state || null,
    alert_above: numeric ? num(f.alert_above) : null, alert_below: numeric ? num(f.alert_below) : null };
  const alerts = !!b.alert_state || b.alert_above != null || b.alert_below != null;
  b.notify_on_alert = alerts && !!f.notify_on_alert;
  if (f.printer) b.block_print = alerts && !!f.block_print;
  return b;
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export function bytes(n) {
  if (n == null) return '';
  let i = 0;
  while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i += 1; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${UNITS[i]}`;
}
