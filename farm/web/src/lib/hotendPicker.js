// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hotend picker that Home opens on a printer with a hotend rack (H3C, P3C).
//
// Those printers home Z on the hotend, and a print's end G-code parks the
// hotend in the rack. The engine's Home picks up the hotend it last saw on the
// toolhead before homing; when it has never seen one it answers 409
// `hotend_needed` with the rack's hotends, and the hub asks which one to load.

const PICKER_CODES = new Set(['hotend_needed', 'hotend_not_in_rack']);

/** The engine's request to pick a hotend, from a failed home call, else null. */
export function hotendRequest(err) {
  const d = err?.detail?.detail;
  if (err?.status !== 409 || !d || typeof d !== 'object' || !PICKER_CODES.has(d.code)) return null;
  const hotends = Array.isArray(d.hotends) ? d.hotends.filter((h) => Number.isInteger(h?.addr_id)) : [];
  if (!hotends.length) return null;
  return { code: d.code, message: typeof d.message === 'string' ? d.message : '', hotends };
}

/** "#RRGGBB" from the rack's RGBA hex, or '' for none / transparent. */
export function hotendSwatch(color) {
  const c = String(color || '').replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(c)) return '';
  if (c.length === 8 && c.slice(6).toLowerCase() === '00') return '';
  return '#' + c.slice(0, 6).toUpperCase();
}

/** PresetSelect options for the rack's hotends. */
export function hotendOptions(hotends) {
  return (hotends || []).map((h) => {
    const n = Number.isInteger(h.position) ? h.position : h.addr_id + 1;
    const nozzle = [h.nozzle_type, h.nozzle_diameter ? `${h.nozzle_diameter} mm` : ''].filter(Boolean).join(' ');
    const sub = [`Rack position ${n}`, h.filament_id ? `filament ${h.filament_id}` : ''].filter(Boolean).join(' · ');
    const swatch = hotendSwatch(h.filament_color);
    return {
      value: String(h.addr_id),
      label: nozzle ? `Hotend ${n} · ${nozzle}` : `Hotend ${n}`,
      sub,
      ...(swatch ? { swatch } : {})
    };
  });
}

/** The line the picker opens with, in the printer's name. */
export function hotendPrompt(request, printerName) {
  const name = printerName || 'This printer';
  if (request?.code === 'hotend_not_in_rack') return request.message || `${name} has no hotend at that rack position. Pick another one.`;
  return `${name} has no hotend on its toolhead, and it homes Z on the hotend. The hub hasn't seen which one it used last, so pick the one to load.`;
}
