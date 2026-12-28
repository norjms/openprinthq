// PrusaLink's upload, for slicers that only offer PrusaLink for a printer (PrusaSlicer with an MK4 profile does). The
// slicer sends the bare file with PUT; it is packed as the form the other uploads use, so there is one way in.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomBytes } from 'node:crypto';

/** The last part of the address as a file name, or null for one no slicer makes. */
export function fileName(path) {
  const name = String(path || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  return name && name !== '.' && name !== '..' && name.length <= 250 ? name : null;
}

/** `Print-After-Upload: ?1` is PrusaLink's yes, as a structured header; `?0` and nothing are no. */
export const wantsPrint = (header) => /^\s*(\?1|1|true)\s*$/i.test(String(header || ''));

/** One file and whether to print it, as a multipart form: {type, body}. */
export function asForm(name, data, print) {
  const line = 'ophq-' + randomBytes(18).toString('hex');
  return { type: 'multipart/form-data; boundary=' + line,
    body: Buffer.concat([Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="print"\r\n\r\n${print ? 'true' : 'false'}\r\n` +
      `--${line}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    data, Buffer.from(`\r\n--${line}--\r\n`)]) };
}

/** What a slicer reads before it sends: one place to put files, which is the farm's library. */
export const STORAGE = { storage_list: [{ path: '/local', name: 'OpenPrintHQ', type: 'LOCAL', read_only: false, available: true, free_space: 100 * 1024 ** 3 }] };
