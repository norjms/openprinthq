// Print a failed job again, from its row in the print queue: on the same printer, or on another one.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The failed row stays as it is, so the failure keeps its place in the history; what goes in the queue is a new job made
// from it, ahead of the others. A farm can be set to start jobs without waiting for a clear plate, so a plate that isn't marked
// clear is asked about first: the failed print may still be on it.
import { readable } from './printerErrors.js';

/** The rows that can be printed again: the ones that ended without a good print. */
export const canRequeue = (q) => /fail|cancel|skip/i.test(q?.status || '') && !!(q.library_file_id || q.archive_id);

// What the job is, whichever printer prints it.
const JOB = ['plate_id', 'filament_overrides', 'priority', 'match_level', 'auto_off_after', 'max_retries', 'bed_levelling', 'flow_cali', 'vibration_cali',
  'layer_inspect', 'timelapse', 'use_ams', 'nozzle_offset_cali', 'confirm_outcome', 'preheat_override', 'preheat_chamber_target_override', 'gcode_injection',
  'project_id', 'cost_center_id'];

/** The new job for the engine. printerId null: where the failed one was to print; held leaves it waiting for a release. */
export function requeueBody(q, printerId = null, held = false) {
  const body = Object.fromEntries(JOB.filter((k) => q[k] != null).map((k) => [k, q[k]]));
  if (q.library_file_id && q.library_file_name !== null) body.library_file_id = q.library_file_id; else body.archive_id = q.archive_id;
  if (printerId != null && printerId !== q.printer_id) body.printer_id = printerId;
  else if (q.target_group_id) body.target_group_id = q.target_group_id;
  else if (q.target_model) { body.target_model = q.target_model; if (q.target_location) body.target_location = q.target_location; }
  else {
    body.printer_id = q.printer_id;
    // The spools somebody picked for it. A match the farm made itself is made again: the spools may have moved since.
    if (q.filament_confirmed && q.ams_mapping?.length) body.ams_mapping = q.ams_mapping;
    if (q.nozzle_rack_choice) body.nozzle_rack_choice = q.nozzle_rack_choice;
    if (q.skip_filament_check) body.skip_filament_check = true;
  }
  if (held) body.manual_start = true; else body.insert_at_top = true;
  return body;
}

/** The printers a job could start on, of those whose plate is not marked clear. printerId null: the job's own printer, or for
 *  a job without one every printer it fits. statusOf(id) reads a printer; one that can't be read counts as not clear. */
export async function notClear(q, printers, statusOf, printerId = null) {
  const id = printerId ?? q.printer_id;
  const could = id != null ? printers.filter((p) => p.id === id) : printers.filter((p) => !q.target_model || !p.model || p.model === q.target_model);
  if (id != null && !could.length) could.push({ id, name: q.printer_name || 'The printer' });
  const live = await Promise.all(could.map((p) => statusOf(p.id).catch(() => null)));
  return could.filter((p, i) => !live[i] || live[i].awaiting_plate_clear);
}

/** Why it failed, as the engine wrote it down ("[0702-8028] Failed to feed filament ...; [0C00-...]"): [{text, code}],
 *  the ones that say something. A failure with only codes gives the first code. */
export function failure(message) {
  const all = String(message || '').split(/;\s+(?=\[)/).map((part) => {
    const m = /^\[([0-9A-Fa-f_-]{8,19})\]\s*(.*)$/s.exec(part.trim());
    return m ? { code: m[1].replace('_', '-'), text: m[2].trim() } : { code: null, text: part.trim() };
  }).filter((x) => x.text || x.code);
  // The short code is the error the print stopped on; the long ones are what else the printer was reporting.
  const said = all.filter((x) => readable(x.text)).sort((a, b) => (b.code?.length === 8 || 0) - (a.code?.length === 8 || 0));
  return said.length ? said : all.slice(0, 1).map((x) => ({ ...x, text: x.text || `The printer gave only a code (${x.code})` }));
}

const WAITS = /^(busy|plate not cleared|offline|out of service)/i;

/** The other printers for a job: [{id, name, ok, why, waits, reslice}]. rows is the engine's check of the file on every
 *  printer (POST /queue/preflight), kinds the farm's printers with their connection. ok: it can go there as it is, now or
 *  after `waits`. reslice: it is another model, which only a new slice can print on. */
export function elsewhere(q, rows, kinds) {
  const kind = (id) => kinds.find((p) => p.id === id)?.kind || '';
  const from = kind(q.printer_id), made = q.sliced_for_model || 'another printer';
  return (rows || []).filter((r) => r.printer_id !== q.printer_id).map((r) => {
    const why = r.reasons || [], stops = why.filter((x) => !WAITS.test(x)), waits = why.filter((x) => WAITS.test(x));
    const other = stops.some((x) => /^file sliced for/i.test(x));
    // A printer that doesn't tell its model passes the engine's check: another make can't read the file all the same.
    const unknown = !other && !r.model && q.sliced_for_model && from && kind(r.printer_id) !== from;
    if (other || unknown) return { id: r.printer_id, name: r.name, ok: false, reslice: true, why: `It was sliced for the ${made}.`, waits: '' };
    const words = stops.map((x) => x.replace(/^needs /i, 'It needs ').replace(/^missing filament: /i, 'It has no ').replace(/(\d)mm/g, '$1 mm').replace(/([^.])$/, '$1.'));
    return { id: r.printer_id, name: r.name, ok: !stops.length, reslice: false, why: words.join(' '),
      waits: waits.map((x) => x.replace(/^out of service.*/i, 'out of service')).join(', ') };
  }).sort((a, b) => b.ok - a.ok || a.reslice - b.reslice || a.name.localeCompare(b.name));
}

/** What the engine needs to check a job on every printer. */
export const checkBody = (q) => ({ ...(q.library_file_id && q.library_file_name !== null ? { library_file_id: q.library_file_id } : {}),
  ...(q.nozzle_diameter ? { nozzle_diameter: q.nozzle_diameter } : {}), ...(q.bed_type ? { bed_type: q.bed_type } : {}),
  ...(q.sliced_for_model ? { sliced_for_model: q.sliced_for_model } : {}),
  filament_types: String(q.filament_type || '').split(',').map((x) => x.trim()).filter(Boolean) });
