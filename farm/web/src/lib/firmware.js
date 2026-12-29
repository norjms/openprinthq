// What the firmware check says about each printer. The engine answers `status` (its docs/firmware-check.md); an engine from
// before that has none, and then nothing is known unless it found an update.
const CHIPS = {
  up_to_date: ['ok', 'Up to date'],
  update_available: ['warn', 'Update'],
  newer_develop_build: ['', 'Newer develop build'],
  failed: ['warn', "Couldn't check"],
  no_source: ['', 'No update source'],
  off: ['', 'Checks are off'],
};

export function firmwareAnswer(u) {
  const status = CHIPS[u.status] ? u.status : u.update_available ? 'update_available' : 'failed';
  const [tone, label] = CHIPS[status];
  return {
    status, tone,
    label: status === 'update_available' && u.latest_version ? `Update to ${u.latest_version}` : label,
    // A reason needs no hover to be read; the version of a develop build says which one it is.
    note: u.reason || (status === 'newer_develop_build' ? u.latest_version : '') || '',
    file: status === 'update_available' && u.download_url && u.release_notes?.includes('PrusaLink') ? u.download_url : null,
  };
}

const some = (n, one, more) => `${n} ${n === 1 ? one : more}`;

/** The line under the heading. "All up to date" only when every printer was compared. */
export function firmwareSummary(updates) {
  const n = (s) => updates.filter((u) => firmwareAnswer(u).status === s).length;
  if (!updates.length) return 'No printers to check';
  if (n('up_to_date') === updates.length) return 'All up to date';
  if (n('off') === updates.length) return 'Checks are off';
  return [
    n('update_available') && some(n('update_available'), 'update available', 'updates available'),
    n('failed') && `${n('failed')} couldn't be checked`,
    n('newer_develop_build') && some(n('newer_develop_build'), 'newer develop build', 'newer develop builds'),
    n('no_source') && `${n('no_source')} without a source`,
    n('up_to_date') && `${n('up_to_date')} up to date`,
  ].filter(Boolean).join(', ');
}
