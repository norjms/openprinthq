// OpenPrintHQ Farm control-plane - what each person may do on the farm
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hub owns people's roles and permissions. With the list of who may use which printer (team.js) it sends what
// each person may do on the farm:
//
//   watch      see printers, cameras, the queue, files, spools and history
//   queue      send work: upload files, slice, add jobs, order the queue, take waiting jobs out, fill projects
//   control    everything else a person changes: printer commands, Set ready, filament slots, maintenance, settings
//   inventory  the hub's permission to adjust stock: spools, their locations and labels
//
// An owner has all of them, and a few things are an owner's alone (OWNER below, ownerOnlyInEngine in team.js).
//
// Every request is checked here, whatever it came through: a signed-in page, a personal key, the print host, the
// OrcaSlicer add-on, a browser extension's key. A key does what its scope AND its person's rights allow, so a key
// made before someone became a viewer is a viewer's key from then on. Anything that changes something and is not
// named below needs control, so a route added later is closed until someone opens it.
//
// Someone with no printers (new people start that way, until an owner picks some in the hub) sends no work and controls
// nothing, whatever the hub gave them: they watch, and look after spools if they may.
//
// Someone in the list whose rights have not arrived (an older hub sends none) only watches; someone who is not in
// the list does nothing. This module is pure; server.js does the I/O.

export const RIGHTS = ['watch', 'queue', 'control', 'inventory'];

const normEmail = (e) => String(e || '').trim().toLowerCase();

/** The "rights" part of a pushed list, checked: { "<email>": [rights] }. Names this farm does not know are left out. */
export function parseRights(value) {
  if (value === undefined || value === null) return { rights: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'rights must be an object' };
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (!Array.isArray(v)) return { error: `the rights of ${k} must be a list` };
    out[normEmail(k)] = RIGHTS.filter((r) => v.includes(r));
  }
  return { rights: out };
}

/** Is this someone who may use no printer at all? Owners have every one. */
export function noPrinters(map, email, isOwner) {
  const e = normEmail(email);
  if (isOwner || map?.owners?.includes(e)) return false;
  const v = Object.hasOwn(map?.people || {}, e) ? map.people[e] : null;
  return Array.isArray(v) && v.length === 0;
}

/** What one person may do on the farm: a list of rights. */
export function rightsFor(map, email, isOwner) {
  if (isOwner) return [...RIGHTS];
  const e = normEmail(email);
  if (map?.owners?.includes(e)) return [...RIGHTS];
  if (!Object.hasOwn(map?.people || {}, e)) return [];
  const mine = map.rights && Object.hasOwn(map.rights, e) ? map.rights[e] : null;
  if (!Array.isArray(mine)) return ['watch'];
  const without = noPrinters(map, e, false) ? ['queue', 'control'] : [];
  return RIGHTS.filter((r) => mine.includes(r) && !without.includes(r));
}

// ---------- what a request needs ----------
// Each answer is a list of rights, any one of which is enough, or 'owner'.
const WATCH = ['watch'];
const QUEUE = ['queue'];
const CONTROL = ['control'];
const SPOOLS = ['control', 'inventory'];

const isRead = (m) => m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
const first = (rules, method, path) => rules.find(([methods, re]) => (methods === '*' || methods.split(' ').includes(method)) && re.test(path))?.[2];

// Engine writes, first match wins. Paths are the engine's own, as it will read them (engineReads in team.js).
const ENGINE = [
  // Accounts, sign-ins, keys and backups: a key of the engine's own, or a changed sign-in, would step past
  // everything checked here.
  ['*', /^\/api\/v1\/(auth|mfa|users|groups|api-keys|connect|github-backup|local-backup|support|updates)(\/|$)/, 'owner'],
  ['*', /^\/api\/v1\/cloud\/(login|verify|token|logout)(\/|$)/, 'owner'],
  ['*', /^\/api\/v1\/orca-cloud(\/|$)/, 'owner'],
  // The Discord bot: its token, and who may ask it to pause a print.
  ['*', /^\/api\/v1\/chat-agent(\/|$)/, 'owner'],

  // Looking, though it is asked with a POST: a camera's video, a fresh status, a check before sending.
  ['POST', /^\/api\/v1\/printers\/(camera\/stream-token|\d+\/camera\/(webrtc|stop)|\d+\/refresh-status)\/?$/, WATCH],
  ['POST', /^\/api\/v1\/(queue\/preflight|cloud\/filament-info)\/?$/, WATCH],

  // The queue: jobs that have not started. Stopping or closing a print, and letting a printer go on after a
  // failed one, are control (below, by default).
  ['POST', /^\/api\/v1\/queue\/?$/, QUEUE],
  ['PATCH DELETE', /^\/api\/v1\/queue\/(\d+|bulk)\/?$/, QUEUE],
  ['POST', /^\/api\/v1\/queue\/(reorder|\d+\/(start|cancel))\/?$/, QUEUE],
  ['*', /^\/api\/v1\/queue\/batches(\/|$)/, QUEUE],
  ['POST', /^\/api\/v1\/filament-matching\/queue\/\d+\/mapping\/?$/, QUEUE],

  // Files and projects: getting work ready. Deleting them, and mounting a server's folder, are control.
  ['POST PUT PATCH DELETE', /^\/api\/v1\/library\/uploads(\/|$)/, QUEUE],
  ['*', /^\/api\/v1\/library\/(folders\/external|bulk-delete|purge|trash)(\/|$)/, CONTROL],
  ['POST PUT PATCH', /^\/api\/v1\/library\//, QUEUE],
  ['POST', /^\/api\/v1\/archives\/(upload(-bulk|-source)?|\d+\/(slice|reprint|slicer-token|source-slicer-token))\/?$/, QUEUE],
  ['POST', /^\/api\/v1\/(makerworld\/(resolve|import)|manyfold\/import)\/?$/, QUEUE],
  ['POST', /^\/api\/v1\/slicer-pipelines\/\d+\/(check-eligibility|run|cancel|retry-failed)\/?$/, QUEUE],
  ['DELETE', /^\/api\/v1\/projects\/\d+\/?$/, CONTROL],
  ['*', /^\/api\/v1\/projects(\/|$)/, QUEUE],

  // Spools: people who look after stock do this in the hub too.
  ['*', /^\/api\/v1\/(inventory|spoolman\/(inventory|spools|labels)|filament-catalog|label-templates)(\/|$)/, SPOOLS]
];

/** What a request to the engine needs. `path` is the path as the engine reads it, without its query. */
export function engineNeeds(method, path) {
  const m = String(method || 'GET').toUpperCase();
  if (isRead(m)) return WATCH;
  return first(ENGINE, m, String(path || '')) || CONTROL;
}

// The farm's own routes, as they are declared in server.js. 'body' is decided by what the request asks for.
const FARM = [
  // A person's own keys. What a key can do is capped by its person's rights, and a new one asks for no more.
  ['POST DELETE', /^\/api\/(access-keys|api-keys)(\/|$)/, WATCH],
  ['POST', /^\/api\/camera\/webrtc\//, WATCH],

  ['POST', /^\/api\/slicer\/(printhost-key|addon-key|desktop-connect|desktop-open)$/, QUEUE],
  ['POST', /^\/api\/(pub\/v1\/)?storage\/presign$/, 'body'],
  ['POST', /^\/api\/storage\/copy$/, QUEUE],
  ['POST', /^\/api\/(pub\/v1\/)?storage\/rescan$/, QUEUE],
  ['POST', /^\/api\/pub\/v1\/ingest\/metadata$/, QUEUE],
  ['POST', /^\/api\/batch(\/|$)/, QUEUE],
  ['POST', /^\/printhost\/(p\/[^/]+\/)?(api\/files\/local|server\/files\/upload)$/, QUEUE],
  ['PUT', /^\/printhost\/(p\/[^/]+\/)?api\/v1\/files\/./, QUEUE],
  // The model library: adding and sorting is getting work ready; deleting is control, also when it comes as a POST.
  ['POST', /^\/api\/library\/(.*\/)?bulk-delete$/, CONTROL],
  ['POST PUT PATCH', /^\/api\/library\//, QUEUE],

  ['POST PUT', /^\/printhost\/(tags|genfilament)\//, SPOOLS]
];

/** What a request to one of the farm's own routes needs. A route not named here reads with watch and changes with
 *  control. */
export function farmNeeds(method, path, body) {
  const m = String(method || 'GET').toUpperCase();
  if (isRead(m)) return WATCH;
  const p = String(path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const need = first(FARM, m, p) || CONTROL;
  if (need !== 'body') return need;
  // A signed address for one object in the farm's storage: reading it is watching, replacing it sends work.
  const asked = String(body?.method || 'PUT').toUpperCase();
  if (asked === 'GET' || asked === 'HEAD') return WATCH;
  return asked === 'PUT' ? QUEUE : CONTROL;
}

/** Do these rights cover what a request needs? ('owner' is never covered by rights: an owner is asked for apart.) */
export const covers = (rights, need) => Array.isArray(need) && need.some((r) => rights.includes(r));

const WHAT = {
  watch: 'you are not on this farm; an owner adds people on the People page',
  queue: 'your role on this farm watches; sending jobs needs the permission "Print farm: Queue"',
  control: 'your role on this farm does not control printers; that needs the permission "Print farm: Control"',
  owner: 'only an owner changes this'
};
export const NO_PRINTERS = 'you have no printers yet; an owner picks them for you on the People page';
/** The reason to give someone who may not. `none`: they have no printers yet, which comes before any permission. */
export const whyNot = (need, none = false) => {
  const first = Array.isArray(need) ? need[0] : 'owner';
  return none && (first === 'queue' || first === 'control') ? NO_PRINTERS : WHAT[first];
};

// ---------- keys ----------

/** The rights a new key of this scope would use, so nobody makes one that promises more than they may do. */
const SCOPE_NEEDS = { read: 'watch', feed: 'watch', submit: 'queue', control: 'control' };
export const mayMakeKey = (rights, scope) => rights.includes(SCOPE_NEEDS[scope]);
