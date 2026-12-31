// The Files page: a row for each file, what its columns sort by, and what the search looks at.
// SPDX-License-Identifier: AGPL-3.0-or-later
const SLICEABLE = new Set(['STL', '3MF', 'OBJ']);
// Sliced already: printable, not sliceable. .bgcode is PrusaSlicer's own, .gco and .g older names of the same.
const PRINTABLE = /\.(gcode(\.3mf)?|bgcode|gco|g)$/;

/** The farm's folders as one list, parents first: [{ id, path, readonly }]. */
export function flatFolders(tree, above = '') {
  return (Array.isArray(tree) ? tree : []).flatMap((f) => {
    const path = above ? `${above} / ${f.name}` : f.name;
    return [{ id: f.id, path, readonly: f.can_write === false || !!f.external_readonly }, ...flatFolders(f.children, path)];
  });
}

export function rowsOf(d, folders = []) {
  const arr = Array.isArray(d) ? d : (d?.files || d?.items || d?.results || []);
  const path = new Map(folders.map((f) => [f.id, f.path]));
  return arr.map((f) => {
    const name = f.name ?? f.filename ?? f.display_name ?? 'file';
    const lower = name.toLowerCase();
    const kind = (name.split('.').pop() || '').toUpperCase();
    const queueable = PRINTABLE.test(lower);
    return {
      id: f.id ?? f.file_id, name, size: f.size ?? f.file_size ?? null, kind, queueable, is3mf: lower.endsWith('.3mf'),
      sliceable: SLICEABLE.has(kind) && !lower.includes('.gcode.') && !queueable, at: f.fs_modified_at || f.created_at || null,
      folder: f.folder_id ?? null, path: path.get(f.folder_id) || '', tags: f.tags || [], printer: f.sliced_for_model || '',
      time: f.print_time_seconds || null, grams: f.filament_used_grams || null, prints: f.print_count || 0,
      notes: !!f.has_notes, link: f.external_url || '', group: f.variant_group_id ?? null
    };
  });
}

const text = (v) => String(v ?? '').toLowerCase();
export const FILE_SORTS = {
  name: (f) => text(f.name), tags: (f) => f.tags.map((t) => text(t.name)).sort().join(' '), printer: (f) => text(f.printer), time: (f) => f.time,
  grams: (f) => f.grams, size: (f) => f.size, prints: (f) => f.prints, at: (f) => text(f.at)
};
/** Without a sorting of your own: the newest first. */
export const newest = (a, b) => String(b.at || '').localeCompare(String(a.at || '')) || b.id - a.id;

/** Does the file fit what was asked? folder is a folder's path and holds the ones below it; tags are ids, all of them. */
export function fits(f, { which = 'all', find = '', folder = '', tags = [] } = {}) {
  if (which !== 'all' && !(which === 'slice' ? f.sliceable : f.queueable)) return false;
  if (folder && f.path !== folder && !f.path.startsWith(folder + ' / ')) return false;
  if (!tags.every((t) => f.tags.some((x) => x.id === t))) return false;
  const all = text([f.name, f.path, f.printer, ...f.tags.map((t) => t.name)].join(' '));
  return text(find).split(/\s+/).filter(Boolean).every((w) => all.includes(w));
}

/** "2 h 5 min"; nothing for a file that doesn't say. */
export function fmtTime(s) {
  if (!s) return '';
  const min = Math.max(1, Math.round(s / 60)), h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
}

/** A file name without what changes from one version to the next: its ending, v2, rev 3, (1), final, a date. */
export function jobName(name) {
  return text(name).replace(/(\.gcode)?\.(3mf|gcode|bgcode|gco|g|stl|obj)$/, '').replace(/\b\d{4}-\d\d-\d\d\b/g, ' ').replace(/\(\d+\)/g, ' ').replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/(^| )(v|ver|version|rev|r)[ .]?\d+(\.\d+)*(?= |$)/g, ' ').replace(/ (final|new|old|copy|fixed)(?= |$)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The waiting jobs that could print this file instead of theirs: [{ q, same }], the same thing's first. A job with a file
 *  for each printer model picks its own, so it is left out. */
export function jobsFor(file, queue) {
  const mine = jobName(file.name);
  return (Array.isArray(queue) ? queue : queue?.items || [])
    .filter((q) => q.status === 'pending' && !(q.variants || []).length && q.library_file_id !== file.id)
    .map((q) => ({ q, same: !!mine && jobName(q.library_file_name || q.archive_name) === mine }))
    .sort((a, b) => b.same - a.same || (a.q.position ?? 0) - (b.q.position ?? 0));
}
