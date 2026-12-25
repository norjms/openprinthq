// OpenPrintHQ Farm control-plane - open collections of filament profiles
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Three collections whose license lets anyone use them (MIT), read from GitHub when someone searches:
//
//   polymaker     Polymaker's own profiles, tuned per printer (github.com/Polymaker3D/Polymaker-Preset, index.json)
//   colorfabb     colorFabb's own profiles (github.com/colorfabb/printer-profiles)
//   openprinttag  the OpenPrintTag database: temperatures and densities of many makers' filaments
//
// Only these addresses are ever asked, and only for files their own lists name. Nothing about the farm goes along.
// The page reads what comes back exactly as it reads a file someone drops on it.

const API = 'https://api.github.com/repos/', RAW = 'https://raw.githubusercontent.com/', WEB = 'https://github.com/';
export const SOURCES = {
  polymaker: { name: 'Polymaker', repo: 'Polymaker3D/Polymaker-Preset', branch: 'main', license: 'MIT', what: "the maker's own profiles" },
  colorfabb: { name: 'colorFabb', repo: 'colorfabb/printer-profiles', branch: 'main', license: 'MIT', what: "the maker's own profile" },
  openprinttag: { name: 'OpenPrintTag', repo: 'OpenPrintTag/openprinttag-database', branch: 'main', license: 'MIT', what: 'temperatures and density' }
};
const DAY = 24 * 3600 * 1000;
const MAX_FILES = 24, MAX_BYTES = 1024 * 1024;

/** Polymaker's index as entries: one per material, with the printers each file is for. */
export function polymakerEntries(index) {
  const by = new Map();
  for (const p of index?.presets || []) {
    if (typeof p.path !== 'string' || !/^preset\/.+\.(json|ini)$/.test(p.path) || p.path.includes('..')) continue;
    if (!by.has(p.material)) by.set(p.material, { source: 'polymaker', id: p.material, name: `Polymaker ${p.material}`, files: [] });
    by.get(p.material).files.push({ path: p.path, slicer: p.slicer, models: (p.compatiblePrinters || []).map((c) => String(c.fullName || '').replace(/\s*\(?\d\.\d+ nozzle\)?$/, '')) });
  }
  return [...by.values()];
}
/** colorFabb: one profile per material and slicer, for any printer. Bambu Studio's is taken. */
export const colorfabbEntries = (tree) => (tree?.tree || []).filter((t) => /^[^/]+\.json$/.test(t.path))
  .map((t) => ({ source: 'colorfabb', id: t.path, name: t.path.replace(/\.json$/, ''), files: [{ path: 'BambuStudio/filament/' + t.path, models: [] }] }));
const words = (slug) => slug.replace(/-/g, ' ').replace(/(^| )([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(pla|petg|abs|asa|tpu|pc|pa|cf|gf|pva|hips|pctg|pet)\b/gi, (m) => m.toUpperCase());
/** OpenPrintTag: a file per filament and color, brand/slug.yaml. */
export const openprinttagEntries = (tree) => (tree?.tree || []).filter((t) => /^[^/]+\/[^/]+\.yaml$/.test(t.path))
  .map((t) => { const slug = t.path.split('/')[1].replace(/\.yaml$/, ''); return { source: 'openprinttag', id: t.path, name: words(slug), files: [{ path: 'data/materials/' + t.path, models: [] }] }; });

/** The files of an entry worth having for these printers; without one for any of them, the ones of Bambu Studio. */
export function filesFor(entry, models) {
  const mine = entry.files.filter((f) => f.models.some((m) => models.includes(m)));
  const pick = mine.length ? mine : entry.files.filter((f) => !f.slicer || f.slicer === 'BambuStudio');
  return (pick.length ? pick : entry.files).slice(0, MAX_FILES);
}

export function filamentLibrary({ fetchImpl = fetch, now = Date.now, log = () => {} } = {}) {
  const lists = new Map();
  async function get(url, json) {
    const r = await fetchImpl(url, { headers: { accept: json ? 'application/json' : 'text/plain', 'user-agent': 'OpenPrintHQ' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
    return json ? r.json() : r.text();
  }
  const load = {
    polymaker: async (s) => polymakerEntries(await get(`${RAW}${s.repo}/${s.branch}/index.json`, true)),
    colorfabb: async (s) => colorfabbEntries(await get(`${API}${s.repo}/git/trees/${s.branch}:BambuStudio/filament`, true)),
    openprinttag: async (s) => openprinttagEntries(await get(`${API}${s.repo}/git/trees/${s.branch}:data/materials?recursive=1`, true))
  };
  async function list(source) {
    const have = lists.get(source);
    if (have && (have.busy || now() - have.at < (have.entries.length ? DAY : 5 * 60 * 1000))) return have.busy || have.entries;
    const busy = load[source](SOURCES[source]).then((entries) => { lists.set(source, { at: now(), entries }); return entries; }, (e) => {
      log(`filament library: ${source}: ${e.message}`);
      // An older list is better than none, and a source that is down isn't asked again at once.
      lists.set(source, { at: have?.entries.length ? now() - DAY + 5 * 60 * 1000 : now(), entries: have?.entries || [], error: e.message });
      return lists.get(source).entries;
    });
    lists.set(source, { at: now(), entries: have?.entries || [], busy });
    return busy;
  }
  return {
    /** Entries with every word of `q` in their name, makers' own profiles first. */
    async search(q, limit = 60) {
      const w = String(q || '').toLowerCase().slice(0, 100).split(/\s+/).filter(Boolean);
      const all = await Promise.all(Object.keys(SOURCES).map(list));
      if (all.every((l) => !l.length)) throw Object.assign(new Error('The collections could not be reached.'), { status: 502 });
      if (!w.length) return [];
      const has = (n) => { const t = ' ' + n.toLowerCase(); return w.every((x) => t.includes(x)); };
      const exact = (n) => { const t = n.toLowerCase().split(/[\s-]+/); return w.filter((x) => t.includes(x)).length; };
      return all.map((l) => l.filter((e) => has(e.name)).sort((a, b) => exact(b.name) - exact(a.name) || a.name.length - b.name.length || a.name.localeCompare(b.name))).flat().slice(0, limit)
        .map((e) => ({ source: e.source, id: e.id, name: e.name, collection: SOURCES[e.source].name, what: SOURCES[e.source].what, license: SOURCES[e.source].license }));
    },
    /** What one entry's files hold: { url, files: [{ name, text }] }. */
    async files(source, id, models) {
      const s = SOURCES[source];
      const entry = s && (await list(source)).find((e) => e.id === id);
      if (!entry) throw Object.assign(new Error('That filament is not in the collection any more.'), { status: 404 });
      const files = await Promise.all(filesFor(entry, models).map(async ({ path }) => {
        const text = await get(`${RAW}${s.repo}/${s.branch}/${path.split('/').map(encodeURIComponent).join('/')}`);
        if (text.length > MAX_BYTES) throw new Error('a file is too large');
        return { name: path.split('/').pop(), text };
      }));
      return { url: `${WEB}${s.repo}`, files };
    }
  };
}
