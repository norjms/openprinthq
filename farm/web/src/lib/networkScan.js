// Looking for every kind of printer on a network at once, and saying what was found of each.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engine has a scan for each family: Bambu Lab (its announcements), Klipper (Moonraker's port) and the others
// (PrusaLink, OctoPrint, Duet, Snapmaker, FlashForge). They run side by side.

export const KIND_LABEL = {
  bambu: 'Bambu Lab', klipper: 'Klipper', prusalink: 'PrusaLink', octoprint: 'OctoPrint', duet: 'Duet',
  snapmaker: 'Snapmaker', flashforge: 'FlashForge', mks: 'MKS'
};
export const SCANS = [
  { key: 'bambu', label: 'Bambu Lab', start: 'discoverScan', status: 'discoverScanStatus', list: 'discoveredPrinters', ct: 'bambu' },
  { key: 'klipper', label: 'Klipper', start: 'discoverKlipperScan', status: 'discoverKlipperScanStatus', list: 'discoveredKlipperPrinters', ct: 'klipper' },
  { key: 'others', label: 'Prusa, OctoPrint, Duet, Snapmaker, FlashForge', start: 'discoverOthersScan', status: 'discoverOthersScanStatus', list: 'discoveredOthers' }
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function one(api, scan, subnet, onprogress, sleep) {
  await api[scan.start](subnet, 1.5);
  for (let i = 0; i < 80; i++) {
    await sleep(1500);
    const s = await api[scan.status]();
    onprogress(s.scanned || 0, s.total || 0);
    if (!s.running) break;
  }
  return ((await api[scan.list]()) || []).map((p) => ({ ...p, connection_type: p.connection_type || scan.ct }));
}

/** Runs the scans whose key is `kind` ('all' for every one). Answers { found, problems }: a scan that fails says so
 *  and leaves the others' results. A Klipper printer often answers as OctoPrint too: it is listed once, as Klipper. */
export async function scanNetwork(api, subnet, kind = 'all', onprogress = () => {}, sleep = wait) {
  const scans = SCANS.filter((s) => kind === 'all' || s.key === kind);
  const at = Object.fromEntries(scans.map((s) => [s.key, [0, 0]]));
  const done = await Promise.allSettled(scans.map((s) => one(api, s, subnet, (n, of) => {
    at[s.key] = [n, of];
    onprogress(Object.values(at).reduce((a, v) => a + v[0], 0), Object.values(at).reduce((a, v) => a + v[1], 0));
  }, sleep)));
  const found = [], seen = new Set(), problems = [];
  done.forEach((r, i) => {
    if (r.status === 'rejected') {
      const s = scans[i];
      problems.push([404, 405].includes(r.reason?.status)
        ? `${s.label}: this farm engine cannot look for them yet. Update the farm, or add one by its address.`
        : `${s.label}: ${r.reason?.message || 'the scan failed'}`);
      return;
    }
    for (const p of r.value) {
      if (p.ip_address && seen.has(p.ip_address)) continue;
      if (p.ip_address) seen.add(p.ip_address);
      found.push(p);
    }
  });
  return { found, problems };
}

/** "2 Bambu Lab, 1 Klipper", in the order they were found. */
export function countKinds(found) {
  const n = new Map();
  for (const p of found) n.set(p.connection_type, (n.get(p.connection_type) || 0) + 1);
  return [...n].map(([ct, c]) => `${c} ${KIND_LABEL[ct] || ct}`).join(', ');
}
