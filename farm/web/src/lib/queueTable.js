// The print queue's table: what is sorted by what, and what its cells say.
// SPDX-License-Identifier: AGPL-3.0-or-later

const text = (v) => String(v ?? '').toLowerCase();
/** What a column sorts by. Rows are the queue page's own ({name, printer, status, timeSec, grams, priority, position, raw}). */
const BY = {
  position: (q) => q.position,
  job: (q) => text(q.name),
  printer: (q) => text(q.printer || q.targetModel),
  status: (q) => text(q.status),
  priority: (q) => q.priority,
  time: (q) => q.timeSec,
  weight: (q) => q.grams
};
export const SORTS = Object.keys(BY);

const empty = (v) => v == null || v === '';
const compare = (a, b) => (typeof a === 'string' ? a.localeCompare(b, undefined, { numeric: true }) : a - b);

export const isPending = (s) => /pending|queued|wait/i.test(s);
export const isActive = (s) => /print|run|start/i.test(s) && !isPending(s);
/** Printed, failed, stopped or skipped: a job the farm is done with. */
export const isOver = (s) => !isPending(s) && !isActive(s);
const stage = (q) => (q.status == null || isPending(q.status) ? 1 : isActive(q.status) ? 0 : 2);
/** The queue's own order, as the farm starts the jobs: what prints now, then what waits, higher priorities first and by
 *  position within one. The ones that ended come last, the newest first. */
export const queueOrder = (a, b) => stage(a) - stage(b) || (stage(a) === 2 ? b.id - a.id : (stage(a) === 1 ? (b.priority ?? 50) - (a.priority ?? 50) : 0) || a.position - b.position || a.id - b.id);

/** A waiting job put before or after another one: { items: [{ id, position }], priority }. rows are all the waiting jobs, held
 *  ones too. The farm starts higher priorities first whatever the positions, so a job that lands among jobs of another
 *  priority takes theirs; priority is that one, or null when its own still fits. */
export function placeJob(rows, id, beside, after = false) {
  const all = rows.slice().sort(queueOrder), me = all.find((q) => q.id === id), list = all.filter((q) => q.id !== id);
  const near = list.findIndex((q) => q.id === beside);
  if (!me || near < 0) return null;
  const at = near + (after ? 1 : 0), p = (q) => q.priority ?? 50, up = list[at - 1], down = list[at];
  const fits = (!up || p(up) >= p(me)) && (!down || p(down) <= p(me));
  list.splice(at, 0, me);
  return { items: list.map((q, i) => ({ id: q.id, position: i + 1 })), priority: fits ? null : p(list.find((q) => q.id === beside)) };
}

/** Which printer each job goes to, from the engine's own check of it on every printer: { sent: [{ job, printer }], left:
 *  [{ job, why }] }. jobs [{ id, name, timeSec, checks }], checks the rows of GET /queue/ID/preflight. A printer that is only
 *  busy or not cleared will do; the one with the least work in line gets the job. work: { printer id: seconds in line }. */
export function shareOut(jobs, work = {}) {
  const line = { ...work }, sent = [], left = [];
  const waits = (x) => /^(busy|plate not cleared)$/i.test(x);
  for (const job of jobs) {
    const can = (job.checks || []).filter((c) => (c.reasons || []).every(waits));
    if (!can.length) {
      const why = [...new Set((job.checks || []).map((c) => `${c.name}: ${(c.reasons || []).filter((x) => !waits(x)).join(', ')}`))];
      left.push({ job, why: why.length ? `${why.slice(0, 3).join('; ')}${why.length > 3 ? ` and ${why.length - 3} more` : ''}` : 'no printer is of the model it was sliced for' });
      continue;
    }
    const best = can.sort((a, b) => (line[a.printer_id] || 0) - (line[b.printer_id] || 0) || (a.reasons || []).length - (b.reasons || []).length)[0];
    line[best.printer_id] = (line[best.printer_id] || 0) + (job.timeSec || 1800);
    sent.push({ job, printer: { id: best.printer_id, name: best.name } });
  }
  return { sent, left };
}

/** The rows in the order asked for: [{ by, down }], the first one first. Rows without a value go last either way, and rows
 *  that are the same stay in the queue's order. sorts and last: another table's columns, and its own order. */
export function sortRows(rows, orders = [], sorts = BY, last = queueOrder) {
  const known = orders.filter((o) => sorts[o.by]);
  return rows.slice().sort((a, b) => {
    for (const { by, down } of known) {
      const x = sorts[by](a), y = sorts[by](b);
      if (empty(x) || empty(y)) { if (empty(x) !== empty(y)) return empty(x) ? 1 : -1; continue; }
      const c = compare(x, y);
      if (c) return down ? -c : c;
    }
    return last(a, b);
  });
}

/** The order after a click on a column: up, then down, then the queue's own order again. add (Shift) keeps the other
 *  columns and sorts by this one after them. */
export function nextOrder(orders, by, add = false) {
  const now = orders.find((o) => o.by === by);
  const next = !now ? { by, down: false } : now.down ? null : { by, down: true };
  if (!add) return next ? [next] : [];
  if (!now) return [...orders, next].slice(0, 4);
  return next ? orders.map((o) => (o === now ? next : o)) : orders.filter((o) => o !== now);
}

/** A saved order, checked: anything unknown is left out. */
export const readOrder = (v, sorts = BY) => (Array.isArray(v) ? v : []).filter((o) => o && sorts[o.by]).slice(0, 4).map((o) => ({ by: o.by, down: !!o.down }));

/** "12 g", "1.25 kg"; nothing for a file that doesn't say. */
export function fmtWeight(g) {
  if (!g) return '';
  if (g >= 1000) return `${(g / 1000).toFixed(2)} kg`;
  return `${g < 10 ? g.toFixed(1) : Math.round(g)} g`;
}

/** The filaments a job prints with, each once, by the name it has in the slicer or else its material. */
export function filamentNames(q) {
  const list = (q?.filaments || []).map((f) => ({ name: f.name || f.type || '', color: /^#[0-9a-f]{6}/i.test(f.color || '') ? f.color.slice(0, 7) : null }));
  if (!list.length) return String(q?.filament_type || '').split(',').map((x) => ({ name: x.trim(), color: null })).filter((x, i, a) => x.name && a.findIndex((y) => y.name === x.name) === i);
  return list.filter((x, i, a) => x.name && a.findIndex((y) => y.name === x.name && y.color === x.color) === i);
}

const names = (s) => s.split(', ').join(', ');
const CLAUSES = [
  [/^Busy: (.+)$/, (m) => `${names(m[1])} ${m[1].includes(', ') ? 'are' : 'is'} printing.`],
  [/^Offline, no Auto On smart plug: (.+)$/, (m) => `${names(m[1])} ${m[1].includes(', ') ? 'are' : 'is'} off, and no smart plug can switch ${m[1].includes(', ') ? 'them' : 'it'} on.`],
  [/^Offline: (.+)$/, (m) => `${names(m[1])} ${m[1].includes(', ') ? 'are' : 'is'} offline.`],
  [/^Out of service: (.+)$/, (m) => `${names(m[1])} ${m[1].includes(', ') ? 'are' : 'is'} out of service.`],
  [/^Hardware: (.+)$/, (m) => `${m[1]}.`.replace(/ \((needs .+?) \(has (.+?)\)\)/g, ' $1, it has $2')],
  [/^Waiting for filament: (.+)$/, (m) => `Waiting for filament: ${m[1]}.`]
];
/** Why the queue took this printer before another free one, until the job has ended. */
export const chosenText = (q) => (/pending|print|run|active/i.test(q?.status || '') ? q.chosen_because || '' : '');

/** Why a waiting job hasn't started, in sentences. The engine separates its reasons with " | ". */
export function waitingText(q) {
  if (!/pending/i.test(q?.status || '') || !q.waiting_reason) return '';
  return q.waiting_reason.split(' | ').map((part) => {
    const p = part.trim();
    for (const [re, say] of CLAUSES) { const m = p.match(re); if (m) return say(m).replace(/(\d)mm\b/g, '$1 mm'); }
    return p.replace(/(\d)mm\b/g, '$1 mm').replace(/([^.])$/, '$1.');
  }).join(' ');
}

/** Why a job is held, when the farm did it itself: the filament on its printer is not enough, or is another one. */
export function heldText(q) {
  if (!q?.manual_start || !/pending/i.test(q.status || '')) return '';
  const why = waitingText(q);
  if (why) return `The farm held it. ${why}`;
  return q.filament_short ? 'The farm held it: the filament on its printer is not enough for it.' : '';
}

const model = (s) => text(s).replace(/^bambu lab /, '').replace(/[^a-z0-9]/g, '');
/** Is a file sliced for this printer model? A file that doesn't say fits none for sure. */
export const madeFor = (file, printerModel) => !!model(file?.sliced_for_model) && model(file.sliced_for_model) === model(printerModel);
/** The file of the same job for another printer: the member of its group (variant group) made for that model, or null. */
export const alternateFor = (group, printerModel) => (group?.members || []).find((m) => model(m.target_model) === model(printerModel)) || null;

export const PRIORITIES = [[25, 'Low'], [50, 'Normal'], [75, 'High'], [100, 'Urgent']];
export const priorityText = (p) => (PRIORITIES.find(([v]) => v === p) || [])[1] || String(p ?? '');
