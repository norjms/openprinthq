// Where the picture of the print a printer is running is found.
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The gateway path of the running print's picture, or null when nothing is printing. The engine's cover_url is a
 * path of its own; on this origin it is reached under /engine. It is the same for every print, so the job's name
 * goes with it: the next print is another address, and a page left open never keeps the last one's picture.
 */
export function printCoverPath(status) {
  const url = status?.cover_url;
  if (!url) return null;
  return '/engine' + url + (url.includes('?') ? '&' : '?') + 'job=' + encodeURIComponent(status.subtask_name || status.gcode_file || '');
}
