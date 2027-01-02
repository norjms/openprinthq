// Print a job again, from its row in the print queue: on the same printer, or on another one.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The row stays as it is, so the print keeps its place in the history; what goes in the queue is a new job made from it: ahead
// of the others for one that failed, behind them for one that was printed. A farm can be set to start jobs without waiting for a
// clear plate, so a plate that isn't clear, or won't be, is asked about first: the last print may still be on it.
import { readable } from './printerErrors.js';

/** A job that was printed. */
export const wasPrinted = (q) => /complete|done|finish/i.test(q?.status || '');

/** The rows that can be printed again: the ones that ended, well or not. */
export const canRequeue = (q) => (wasPrinted(q) || /fail|cancel|skip/i.test(q?.status || '')) && !!(q.library_file_id || q.archive_id);

/** Which copy of the file to print again, and whether it is still the one that printed: { from: 'library' | 'archive' | null,
 *  changed }. A Bambu Lab printer can print from the farm's record of the job, which keeps its own copy, so a file that was
 *  deleted or changed since is no obstacle there. Any other printer prints only from Files. null: there is no copy left. */
export async function copyToPrint(q, kind, readFile, readArchive) {
  const read = async (id, get) => {
    if (!id) return null;
    try { return await get(id); } catch (e) { if (e.status === 404) return null; throw e; }
  };
  const [file, kept] = await Promise.all([read(q.library_file_id, readFile), q.archive_deleted ? null : read(q.archive_id, readArchive)]);
  const changed = !!(file?.file_hash && kept?.content_hash && file.file_hash !== kept.content_hash);
  if (kept && kind === 'bambu' && (!file || changed)) return { from: 'archive', changed: false };
  return { from: file ? 'library' : null, changed };
}

const fileThere = (q) => !!q.library_file_id && q.library_file_name !== null;

// What the job is, whichever printer prints it.
const JOB = ['plate_id', 'skip_objects', 'filament_overrides', 'priority', 'match_level', 'auto_off_after', 'max_retries', 'bed_levelling', 'flow_cali', 'vibration_cali',
  'layer_inspect', 'timelapse', 'use_ams', 'nozzle_offset_cali', 'confirm_outcome', 'preheat_override', 'preheat_chamber_target_override', 'gcode_injection',
  'project_id', 'cost_center_id', 'note'];

/** The new job for the engine. printerId null: where the first one was to print; held leaves it waiting for a release; from is
 *  the copy to print (copyToPrint). */
export function requeueBody(q, printerId = null, held = false, from = fileThere(q) ? 'library' : 'archive') {
  const body = Object.fromEntries(JOB.filter((k) => q[k] != null).map((k) => [k, q[k]]));
  if (from === 'library') body.library_file_id = q.library_file_id; else body.archive_id = q.archive_id;
  if (printerId != null && printerId !== q.printer_id) body.printer_id = printerId;
  else if (q.target_group_id) body.target_group_id = q.target_group_id;
  else if (q.target_model) { body.target_model = q.target_model; if (q.target_location) body.target_location = q.target_location; }
  else {
    body.printer_id = q.printer_id;
    // The spools and hotends somebody picked for it. A match the farm made itself is made again, and so is every one of a job
    // that was printed: that can be weeks ago, with other spools in the same slots. What was picked although the printer calls
    // it another material goes along either way: the farm takes it while that same filament is in the slot.
    const sure = q.filament_confirmed && !wasPrinted(q);
    if (q.ams_mapping?.length && (sure || q.filament_accepted?.length)) {
      body.ams_mapping = q.ams_mapping;
      if (q.filament_accepted?.length) body.filament_accepted = q.filament_accepted;
      if (!sure) body.filament_confirmed = false;
    }
    if (!wasPrinted(q)) {
      if (q.nozzle_rack_choice) body.nozzle_rack_choice = q.nozzle_rack_choice;
      if (q.skip_filament_check) body.skip_filament_check = true;
    }
  }
  if (held) body.manual_start = true; else if (!wasPrinted(q)) body.insert_at_top = true;
  return body;
}

/** One more of a job that is still waiting: the same in every way, behind the others. */
export function duplicateBody(q) {
  const { insert_at_top, ...body } = requeueBody(q, null, !!q.manual_start);
  return body;
}

const PRINTS = /^(running|printing|prepar|paus|slicing|finishing)/i;

/** The printers a job could start on whose plate is not marked clear, or won't be when the job's turn comes: [{ id, name,
 *  printing }]. printing: it prints now, or has a job in line (lined(id)), and that print is on the plate when this one starts.
 *  printerId null: the job's own printer, or for a job without one every printer it fits. statusOf(id) reads a printer; one
 *  that can't be read counts as not clear. */
export async function notClear(q, printers, statusOf, printerId = null, lined = () => false) {
  const id = printerId ?? (q.target_model || q.target_group_id ? null : q.printer_id);
  const could = id != null ? printers.filter((p) => p.id === id) : printers.filter((p) => !q.target_model || !p.model || p.model === q.target_model);
  if (id != null && !could.length) could.push({ id, name: q.printer_name || 'The printer' });
  const live = await Promise.all(could.map((p) => statusOf(p.id).catch(() => null)));
  return could.map((p, i) => ({ id: p.id, name: p.name, printing: !!live[i] && (PRINTS.test(live[i].state || '') || lined(p.id)), open: !live[i] || !!live[i].awaiting_plate_clear }))
    .filter((p) => p.printing || p.open).map(({ open, ...p }) => p);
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
const words = (x) => x.replace(/^needs /i, 'It needs ').replace(/^missing filament: /i, 'It has no ').replace(/^file (sliced for .*)/i, 'The file was $1').replace(/(\d)mm/g, '$1 mm').replace(/([^.])$/, '$1.');

/** What has changed on a job's own printer since, that stops it there now: { why: [sentences], hard }. hard: a nozzle or a plate,
 *  which the farm doesn't wait for by itself; a spool can still be loaded, or be there without the farm knowing. rows is the
 *  engine's check of the file on every printer. A material somebody replaced with another one on purpose isn't missed. A job for any printer of a model is fine when one of them can take it. */
export function stopsNow(q, rows) {
  const taken = new Set((q.filament_accepted || []).map((x) => (x.wants || '').toUpperCase()));
  const picked = (x) => /^missing filament: /i.test(x) && x.slice(18).split(',').every((t) => taken.has(t.trim().toUpperCase()));
  const own = (rows || []).filter((r) => (q.target_model ? r.model === q.target_model : !q.target_group_id && r.printer_id === q.printer_id));
  const all = own.map((r) => (r.reasons || []).filter((x) => !WAITS.test(x) && !picked(x)));
  if (!all.length || all.some((x) => !x.length)) return { why: [], hard: false };
  const least = all.sort((a, b) => a.length - b.length)[0];
  return { why: least.map(words), hard: least.some((x) => !/^missing filament/i.test(x)) };
}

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
    return { id: r.printer_id, name: r.name, ok: !stops.length, reslice: false, why: stops.map(words).join(' '),
      waits: waits.map((x) => x.replace(/^out of service.*/i, 'out of service')).join(', ') };
  }).sort((a, b) => b.ok - a.ok || a.reslice - b.reslice || a.name.localeCompare(b.name));
}

/** What the engine needs to check a job on every printer. */
export const checkBody = (q, from = fileThere(q) ? 'library' : 'archive') => ({ ...(from === 'library' ? { library_file_id: q.library_file_id } : {}),
  ...(q.nozzle_diameter ? { nozzle_diameter: q.nozzle_diameter } : {}), ...(q.bed_type ? { bed_type: q.bed_type } : {}),
  ...(q.sliced_for_model ? { sliced_for_model: q.sliced_for_model } : {}),
  filament_types: String(q.filament_type || '').split(',').map((x) => x.trim()).filter(Boolean) });
