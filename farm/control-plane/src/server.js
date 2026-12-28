import { setInstanceFeature, setInstanceQuota } from './db.js';
// OpenPrintHQ control-plane — HTTP API
// SPDX-License-Identifier: AGPL-3.0-or-later
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { randomBytes, createPublicKey, createHmac, timingSafeEqual } from 'node:crypto';
import { pool, migrate, upsertUser, getUserByEmail, getUserById, getInstanceForUser as getInstanceForUserRaw, getCompatiblePresets,
  getCircuits, setCircuit, getAutomation, setAutomation,
  createConnector, listConnectors, deleteConnector, setConnectorClientKey,
  getModelName, learnModelName, listModelNames, upsertModelNameForce, setModelNameLock, deleteModelName,
  getSigningPublic, setSigningKey, deleteSigningKey, getBatchById,
  getIntegrationToken, setIntegrationToken, getUserByIntegrationToken,
  getAppearance, setAppearance, getOwnerUserId,
  createInvite, getValidInvite, consumeInvite, listInvites, revokeInvite,
  listUsers, listAllInstances, countUsers,
  getAppSetting, setAppSetting, setSecretSetting, friendlyModelName,
  getUserLogSink, setUserLogSink, listUserLogSinks,
  createPrintHostToken, resolvePrintHostToken, purgePrintHostTokens,
  listPrintHostTokens, revokePrintHostToken, countPrintHostTokens,
  purgeExpiredPrintHostTokens,
  getTenantStorage, setTenantStorage, setTenantQuota, listTenantStorage } from './db.js';
import { createAuthentikUser, linkAuthentikUser, authentikUserExists, authentikConfigured, OWNER_GROUP } from './authentik.js';
import { garageConfigured, ensureTenantStorage, usage as storageUsage,
  setQuota as setBucketQuota, defaultQuotaBytes, clusterHealth as storageHealth,
  s3EndpointPublic, s3EndpointLan, s3EndpointEngine, s3PathPrefix, s3Region, presignTtl } from './garage.js';
import { presign, signedRequest } from './s3sign.js';
import { registerConnectorRoutes, connectorOnline, isConnectorOnline, proxyViaConnector, openTcpStream, connectorEvictionCount, connectorHasDuplicateAgents, connectorClientIdentity } from './connector.js';
import { provisionForUser, ensureEngineBucketMount, ensureVault, vaultScan, vaultBase, vaultEnabled, joinVaultNetwork } from './provisioner.js';
import { ensureSpoolman, touchSpoolman, spoolmanEnabled } from './spoolman.js';
import { registerTagWriterRoutes, accessKeyUser } from './tagwriter.js';
import { handsOut, typedLately } from './signin.js';
import { fromGateway, vouched, framePassFits, gatewayConfigured } from './gateway.js';
import { API_KEY_PREFIX, SCOPES, scopeFor, presentedKey, keyCaller, normalizeScope, withoutSecrets } from './apikeys.js';
import { holdsCredentials, keepHidden } from './credentials.js';
import { registerGenFilamentRoutes } from './genfilament.js';
import { registerFilamentRoutes, migrateFilaments } from './filament-routes.js';
import { filamentLibrary } from './filament-library.js';
import { registerTagPageRoutes, spoolCode } from './tagpage.js';
import { vaultUserHeaders } from './vault-auth.js';
import { startBatch, activeBatchForUser, advanceBatch, cancelBatch, startOrchestrator } from './batch.js';
import { activateRoute, deactivateRoute, reconcileRoutes } from './routing.js';
import { generateKeyPair, encryptPrivate, invalidateSigningCache, ensureKeyPair, fingerprint } from './signing.js';
import { ensureStream, iceServers, turnCredentials, mintTurn, supportsRtsp, GO2RTC_URL } from './go2rtc.js';
import { setSink, sinkConfigured, shipServer } from './logship.js';
import { dbg } from './debuglog.js';
import { fetchLinkPrinters, linkConfigured } from './link.js';
import { desktopSettings, inboxFor, inboxName, sendToInbox } from './desktop.js';
import { readAddon, addonFor, addonVersion, ADDON_FILE_NAME, desktopPrinters, writeConnection, desktopConnection,
  dropPendingConnection, orcaPrinterPreset, DESKTOP_KEY_LABEL, ADDON_KEY_LABEL } from './orcaslicer.js';
import { engineBaseOf, singleTenant, engineUrl } from './tenancy.js';
import { teamMode, ACCESS_SETTING, parseAccessMap, accessFor, inTeam, listedOwner, allows, onlyPrinter, isAll, ALL,
  checkEngineRequest, mustLookUp, foundElsewhere, engineReads, filterEngineAnswer, filterPrinters, answerHidden } from './team.js';
import { RIGHTS, rightsFor, noPrinters, engineNeeds, farmNeeds, covers, whyNot, mayMakeKey } from './rights.js';
import {
  migrateCameras, cameraList, forApi, scopeFor as cameraScope, addCamera, getCamera, updateCamera, deleteCamera,
  setOwnCamera, registerCamera, keepOpen, cameraFrame, resync as resyncCameras, startCameraSync, isLiveStream
} from './cameras.js';
import { fileName, wantsPrint, asForm, STORAGE } from './prusalink.js';
import { playerMessage, connectorSession } from './cameraSocket.js';
import { cameraSource } from './camera-address.js';

const PORT = Number(process.env.PORT || 8080);
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-insecure-secret-change-me-in-prod-000000';
const COOKIE = 'ophq_sess';
// Host on which per-tenant engine containers publish their ports (CT201 LAN IP).
const ENGINE_HOST = process.env.OPHQ_ENGINE_HOST || '127.0.0.1';
// Dev sign-in is disabled unless explicitly enabled (production = SSO only).
// Every non-empty string is truthy in JS, so a plain !! here treats
// OPHQ_ALLOW_DEV_LOGIN=0 (and "false", and "off") as ENABLED. That is the one
// value an operator would reach for to switch it off, so it is parsed properly.
const ALLOW_DEV_LOGIN = /^(1|true|yes|on)$/i.test(
  String(process.env.OPHQ_ALLOW_DEV_LOGIN ?? '').trim()
);
// Optional shared secret for dev-login. When set, /api/auth/dev-login also
// requires a matching `x-ophq-dev-login` header, so enabling dev sign-in on a
// reachable non-prod tier is "bypass WITH a test key" rather than wide open.
// Empty = no extra gate (backward compatible). Never enable dev-login on prod.
const DEV_LOGIN_SECRET = process.env.OPHQ_DEV_LOGIN_SECRET || '';

// Public base URL of this deployment, used to tell a slicer where to send
// finished plates. It must be the internet-facing name: the slicer session may
// be reaching us from a different network than the control-plane sits on.
const PUBLIC_URL = (process.env.OPHQ_PUBLIC_URL || '').replace(/\/+$/, '');

function engineBase(inst) {
  // Engines are on the internal Docker network, not published to the host —
  // reach them by container name, never via a LAN-exposed port. In single-tenant
  // mode every account shares the one engine at OPHQ_ENGINE_URL (tenancy.js).
  return engineBaseOf(inst);
}

// A query can carry a pass or a token: the log keeps the path.
const app = Fastify({ logger: { serializers: { req: (req) => ({ method: req.method, url: String(req.url).split('?')[0],
  host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort }) } }, trustProxy: true, bodyLimit: 1024 * 1024 * 1024 });
// Without a SESSION_SECRET the cookies are signed with one made up for this run: a known default would let anyone sign
// in as anyone.
await app.register(cookie, { secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex') });
// Needed for the connector's multiplexed tunnel (/api/connector/ws). Registered
// before routes so the upgrade handler is in place when they're declared.
await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });

// Buffer non-JSON bodies raw so the engine gateway can forward file uploads
// (multipart) and binary verbatim, preserving the original content-type/boundary.
app.addContentTypeParser(/^multipart\/form-data/, { parseAs: 'buffer' }, (req, body, done) => done(null, body));
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (req, body, done) => done(null, body));
app.addContentTypeParser('text/x.gcode', { parseAs: 'buffer' }, (req, body, done) => done(null, body));     // PrusaLink's upload

function setSession(reply, email) {
  reply.setCookie(COOKIE, email, {
    path: '/', httpOnly: true, sameSite: 'lax', signed: true,
    maxAge: 60 * 60 * 24 * 30
  });
}

function currentEmail(req) {
  // The app is only reachable through the trusted reverse proxy, which runs
  // Authentik forward-auth and injects the authenticated identity as headers
  // (and strips any client-supplied copies). Trust X-authentik-email when the
  // gateway's secret comes with it (gateway.js); otherwise fall back to the
  // signed dev-login session cookie.
  const ak = vouched(req, 'x-authentik-email');
  if (ak && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ak)) return String(ak).toLowerCase();
  const raw = req.cookies?.[COOKIE];
  if (!raw) return null;
  const un = app.unsignCookie(raw);
  return un.valid ? un.value : null;
}

async function requireUser(req, reply) {
  const email = currentEmail(req);
  if (!email) { reply.code(401).send({ error: 'not authenticated' }); return null; }
  const user = await getUserByEmail(email);
  // No auto-provisioning. An authenticated identity WITHOUT an OpenPrintHQ account
  // must claim one with an invite (POST /api/instance/claim). This closes the
  // social-login bypass where any Google/Microsoft/Facebook sign-in silently
  // created (and could self-promote to owner) an account with no invite.
  if (!user) {
    const made = await teamAutoAccount(req, email);
    if (made) return heldToRights(req, reply, await teamView(made));
    reply.code(403).send({ error: 'no-account', needsInvite: (await countUsers()) > 0 && !teamMode(), team: teamMode() });
    return null;
  }
  return heldToRights(req, reply, await teamView(user));
}

// Roles come from Authentik groups, forwarded by the reverse proxy as X-authentik-groups
// (a "|"- or ","-separated list). Owner = member of OPHQ_OWNER_GROUP; the header
// is trusted only when the gateway secret is present (same guard as identity).
function groupsOf(req) {
  const raw = vouched(req, 'x-authentik-groups');
  return raw ? String(raw).split(/[|,]/).map((s) => s.trim()).filter(Boolean) : [];
}
// Owner = the bootstrapped first account (users.is_owner) OR a current member of
// the Authentik owner group.
function isOwner(req, user) {
  if (actorOf(user)?.is_owner) return true;
  if (!req) return false;
  return groupsOf(req).includes(OWNER_GROUP);
}
async function requireOwner(req, reply) {
  const user = await requireUser(req, reply);
  if (!user) return null;
  if (!isOwner(req, user)) { reply.code(403).send({ error: 'owner access required' }); return null; }
  return user;
}


// ---- team mode (team.js) ---------------------------------------------------
// In team mode the farm is the owner's farm, shared by the team: every person's
// requests act on the owner's account (their printers, queue, library), while
// `actor` keeps who is asking, for their own keys and their printer access.
async function getInstanceForUser(userId) {
  if (teamMode()) {
    const ownerId = await getOwnerUserId();
    if (ownerId) return getInstanceForUserRaw(ownerId);
  }
  return getInstanceForUserRaw(userId);
}
function actorOf(user) { return user?.actor || user; }
async function teamView(user) {
  if (!teamMode() || !user || user.actor) return user;
  const ownerId = await getOwnerUserId();
  if (!ownerId || ownerId === user.id) return user;
  return { ...user, id: ownerId, actor: user };
}
let teamAccessCache = { at: 0, map: null };
async function teamAccessMap() {
  if (teamAccessCache.at && Date.now() - teamAccessCache.at < 3000) return teamAccessCache.map;
  let map = null;
  try {
    const raw = await getAppSetting(ACCESS_SETTING, null);
    map = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
  } catch { map = null; }
  teamAccessCache = { at: Date.now(), map };
  return map;
}
// A person signed in through the installation's sign-in who the hub has listed
// (or who is an owner) gets an account on first visit: no invite in team mode.
// They never get an engine of their own; the owner's farm is theirs to use.
async function teamAutoAccount(req, email) {
  if (!teamMode() || !email) return null;
  if (!(await getOwnerUserId())) return null; // the owner's account comes first, as before
  const listed = inTeam(await teamAccessMap(), email) || groupsOf(req).includes(OWNER_GROUP);
  if (!listed) return null;
  const name = vouched(req, 'x-authentik-name');
  return upsertUser(email, name);
}
// The printers this caller may use: 'all' or a Set of printer ids. A key caller
// is judged by its own account only, never by headers.
async function printerAccess(req, user) {
  if (!teamMode()) return 'all';
  const a = actorOf(user);
  const owner = req && !req.apiKey ? isOwner(req, user) : !!a?.is_owner;
  return accessFor(await teamAccessMap(), a?.email, owner);
}
async function printerAccessForUserId(userId) {
  if (!teamMode()) return 'all';
  const u = await getUserById(userId);
  return u ? accessFor(await teamAccessMap(), u.email, !!u.is_owner) : new Set();
}
// ---- what each person may do (rights.js) ------------------------------------
// Everyone who comes in passes here once they are known: requireUser for a signed-in person, callerFor for an API
// key, printHostUser and the tag writer for the other keys. So no route has to remember to ask, and a new one that
// changes something needs control until rights.js says otherwise.
async function rightsOf(req, user) {
  if (!teamMode()) return [...RIGHTS];
  const a = actorOf(user);
  const owner = req && !req.apiKey ? isOwner(req, user) : !!a?.is_owner;
  return rightsFor(await teamAccessMap(), a?.email, owner);
}
async function hasNoPrinters(req, user) {
  if (!teamMode()) return false;
  const a = actorOf(user);
  return noPrinters(await teamAccessMap(), a?.email, req && !req.apiKey ? isOwner(req, user) : !!a?.is_owner);
}
/** What this request needs: rights, or 'owner'. Null when its address cannot be read. */
function needsOf(req) {
  const route = req.routeOptions?.url || req.url;
  if (route !== '/api/engine/*') return farmNeeds(req.method, route, req.body);
  const path = engineReads(req.url.replace(/^\/api\/engine/, '') || '/');
  return path === null ? null : engineNeeds(req.method, path);
}
async function mayDo(req, reply, user) {
  if (!teamMode()) return true;
  const need = needsOf(req);
  if (need === null) { reply.code(400).send({ error: 'that address cannot be read' }); return false; }
  if (await ownsFarm(req, user)) return true;
  if (covers(await rightsOf(req, user), need)) return true;
  reply.code(403).send({ error: whyNot(need, await hasNoPrinters(req, user)), needs: need });
  return false;
}
async function heldToRights(req, reply, user) {
  if (!(await mayDo(req, reply, user))) return null;
  const route = req.routeOptions?.url || req.url;
  const step = handsOut(req.method, route, route === '/api/engine/*' ? engineReads(req.url.replace(/^\/api\/engine/, '') || '/') : null);
  if (step && !typedLately(req.headers)) {
    reply.code(403).header('sign-in-again', '1').send({ error: `Sign in again to ${step}.` });
    return null;
  }
  return user;
}
// The same for a key that stands for its person: a print host's, the browser extension's, the tag writer's.
async function keyMayDo(req, reply, who) {
  if (!teamMode()) return true;
  const user = await getUserById(who.userId);
  if (!user) { reply.code(401).send({ error: 'invalid or expired API key' }); return false; }
  const need = needsOf(req);
  const map = await teamAccessMap();
  if (user.is_owner || listedOwner(map, user.email) || covers(rightsFor(map, user.email, false), need)) return true;
  reply.code(403).send({ error: whyNot(need, noPrinters(map, user.email, false)), needs: need });
  return false;
}

async function denyPrinter(req, reply, user, printerId) {
  const access = await printerAccess(req, user);
  if (allows(access, printerId)) return false;
  reply.code(404).send({ error: 'printer not found' });
  return true;
}
function ownerOnlyInTeam(req, reply, user) {
  if (!teamMode() || isOwner(req.apiKey ? null : req, user)) return false;
  reply.code(403).send({ error: 'only an owner changes this' });
  return true;
}

// Are stored credentials (printer access codes and the like) kept from this caller? Yes for a key below control, and
// in team mode for everyone who is not an owner, their keys included (credentials.js).
async function credentialsHidden(req, user) {
  if (req.apiKey && req.apiKey.scope !== 'control') return true;
  return !(await ownsFarm(req, user));
}
// Is this caller an owner of the farm: the first account, the owner group, or an owner in the hub's list? Without team
// mode everyone owns their own.
async function ownsFarm(req, user) {
  if (!teamMode() || isOwner(req.apiKey ? null : req, user)) return true;
  return listedOwner(await teamAccessMap(), actorOf(user)?.email);
}

// The hub owns who may use which printer and pushes the whole list here
// whenever it changes. Owners only: a signed-in owner, or an owner's API key
// (the hub's control key).
app.put('/api/team/printer-access', async (req, reply) => {
  if (!teamMode()) return reply.code(404).send({ error: 'team mode is off' });
  let ok = false;
  if (presentedKey(req)) {
    const got = await keyCaller(req, reply, 'control', { resolveToken: resolvePrintHostToken, getUser: getUserById });
    if (!got) return;
    ok = !!got.user?.is_owner;
  } else {
    const user = await requireUser(req, reply); if (!user) return;
    ok = isOwner(req, user);
  }
  if (!ok) return reply.code(403).send({ error: 'owner access required' });
  const parsed = parseAccessMap(req.body);
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  await setAppSetting(ACCESS_SETTING, JSON.stringify(parsed.map));
  teamAccessCache = { at: 0, map: null };
  req.log.info({ people: Object.keys(parsed.map.people).length, rights: !!parsed.map.rights }, 'team printer access updated');
  // Says whether what people may do came along: the hub keeps sending the list until a farm has taken it.
  return { rights: !!parsed.map.rights };
});
app.get('/api/team/printer-access', async (req, reply) => {
  if (!teamMode()) return reply.code(404).send({ error: 'team mode is off' });
  const user = await callerFor(req, reply, 'read'); if (!user) return;
  if (!isOwner(req.apiKey ? null : req, user)) return reply.code(403).send({ error: 'owner access required' });
  return (await teamAccessMap()) || { version: 1, people: {}, owners: [] };
});

// ---- OrcaSlicer ------------------------------------------------------------
// OpenPrintHQ Farm has one slicer, OrcaSlicer: its command line runs headless in
// the slicing service (OPHQ_SLICER_URL), and the OpenPrintHQ installer can add
// the same version of OrcaSlicer as a desktop in the browser
// (OPHQ_ORCASLICER_DESKTOP_URL). The Slice tab shows both and how to send plates
// from the desktop to the farm.
const SLICER_URL = (process.env.OPHQ_SLICER_URL || 'http://orca-slicer-api:3000').replace(/\/+$/, '');
const DESKTOP_URL = (process.env.OPHQ_ORCASLICER_DESKTOP_URL || '').replace(/\/+$/, '');
// Where the desktop sends plates: on the installation's own network, past the proxy, so a
// certificate the desktop does not trust never matters. Computers use the public address.
const DESKTOP_PRINTHOST = (process.env.OPHQ_ORCASLICER_PRINTHOST_URL || '').replace(/\/+$/, '');

async function slicerVersion() {
  try {
    const r = await fetch(SLICER_URL + '/health', { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const d = await r.json();
    return d?.checks?.orcaslicer?.version || null;
  } catch { return null; }
}

app.get('/api/slicer/info', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return {
    version: await slicerVersion(),
    desktop_url: DESKTOP_URL ? DESKTOP_URL + '/' : null,
    print_host: PUBLIC_URL ? PUBLIC_URL + '/printhost' : null,
    desktop_print_host: DESKTOP_URL ? (DESKTOP_PRINTHOST || null) : null,
    // Whether "Open in OrcaSlicer" can send a file to the desktop (B49).
    desktop_open: Boolean(DESKTOP_URL && desktopSettings().inbox),
    print_host_keys: await countPrintHostTokens(actorOf(user).id, 'slicer').catch(() => 0),
    // Q9: the OrcaSlicer add-on for computers, and where this person's desktop stands.
    addon: await addonInfo(),
    desktop: await desktopConnectionView(req)
  };
});

// A key for OrcaSlicer to send plates here, as an OctoPrint print host. It is
// shown once and does not expire; making a new one revokes the last, so a key
// that leaked is one click from useless.
app.post('/api/slicer/printhost-key', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (!PUBLIC_URL) { reply.code(503).send({ error: 'OPHQ_PUBLIC_URL is not set' }); return; }
  await purgePrintHostTokens(actorOf(user).id);
  const token = randomBytes(24).toString('base64url');
  await createPrintHostToken(actorOf(user).id, token, 'orcaslicer', null);
  return { url: PUBLIC_URL + '/printhost', api_key: token, host_type: 'octoprint' };
});

// Open in OrcaSlicer (B49, desktop.js): a file from the library goes to the person's OrcaSlicer desktop, which
// opens it. The desktop is the one the proxy's sign-in says is theirs (X-authentik-username), or the shared one.
app.post('/api/slicer/desktop-open', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const settings = desktopSettings();
  if (!DESKTOP_URL || !settings.inbox) return reply.code(404).send({ error: 'there is no OrcaSlicer desktop here' });
  const login = vouched(req, 'x-authentik-username');
  const dir = inboxFor(settings, login);
  if (!dir) return reply.code(409).send({ error: 'no OrcaSlicer desktop of yours to open it in' });
  const id = Number(req.body?.file_id);
  if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'file_id is required' });
  const name = inboxName(req.body?.name);
  if (!name) return reply.code(400).send({ error: 'OrcaSlicer opens 3MF, STL, OBJ, STEP, AMF, SVG and G-code files' });
  const inst = await getInstanceForUser(user.id);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  const r = await fetch(base + '/api/v1/library/files/' + id + '/download');
  if (!r.ok) return reply.code(r.status === 404 ? 404 : 502).send({ error: 'the library did not give the file' });
  await sendToInbox(dir, name, Buffer.from(await r.arrayBuffer()));
  dbg('slicer', 'file sent to the OrcaSlicer desktop', { userId: user.id, fileId: id, shared: !settings.perPerson });
  return { sent: name, desktop_url: DESKTOP_URL + '/' };
});

// ---- OrcaSlicer sends to the print queue (Q9, orcaslicer.js) -----------------------------------------------
// The add-on file is read once; a farm without one (an old image) offers no download.
let addonCache;
async function addonSource() {
  if (addonCache === undefined) addonCache = await readAddon().catch(() => null);
  return addonCache;
}
async function addonInfo() {
  const src = await addonSource();
  return src && PUBLIC_URL ? { version: addonVersion(src), file: ADDON_FILE_NAME, url: PUBLIC_URL } : null;
}

// The desktop a request is about: the shared one, or the person's own, by the login the proxy vouches for.
function desktopDirFor(req) {
  const settings = desktopSettings();
  if (!DESKTOP_URL || !DESKTOP_PRINTHOST || !settings.inbox) return { settings, dir: null };
  const login = vouched(req, 'x-authentik-username');
  return { settings, dir: inboxFor(settings, login) };
}
async function desktopConnectionView(req) {
  const { dir } = desktopDirFor(req);
  if (!dir) return null;
  const c = await desktopConnection(dir).catch(() => null);
  if (!c) return null;
  const { key, ...view } = c;
  return view;
}

// The farm's address as the desktop reaches it: on the installation's own network, beside the print host.
function desktopFarmUrl() {
  return DESKTOP_PRINTHOST.replace(/\/printhost\/?$/, '');
}

// The active printers this account's key will see, from its engine.
async function farmPrinterList(instanceUserId, access) {
  const inst = await getInstanceForUser(instanceUserId);
  const base = engineBase(inst);
  if (!base) throw new Error('no running instance for this account');
  const r = await fetch(base + '/api/v1/printers/', { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error('the engine did not list its printers');
  const d = await r.json();
  const arr = Array.isArray(d) ? d : (d.printers || d.items || []);
  return arr.filter((p) => p.is_active !== false && allows(access, p.id));
}

// A new key with this label for this person, revoking the ones it replaces: one key per use, so a leaked one is
// one click (or one reconnect) from useless.
async function replaceLabelledKey(actorId, label, scope) {
  for (const t of await listPrintHostTokens(actorId)) {
    if (t.kind === 'api' && t.label === label) await revokePrintHostToken(actorId, t.token_id);
  }
  const secret = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  const { token, tokenId } = await createPrintHostToken(actorId, secret, label, null, 'api', scope);
  return { token, tokenId };
}

// Connect a desktop: a key for it (the person's own desktop can do what they can; a shared desktop only sends
// work, since everyone who opens it uses the key), its printers, and the file the desktop takes.
async function connectDesktop(dir, perPerson, actor, instanceUserId, access) {
  const previous = await desktopConnection(dir).catch(() => null);
  if (previous?.key) await revokePrintHostToken(previous.key.actorId, previous.key.tokenId).catch(() => {});
  await dropPendingConnection(dir);
  const scope = perPerson ? 'control' : 'submit';
  const label = perPerson ? DESKTOP_KEY_LABEL : DESKTOP_KEY_LABEL + ' (shared)';
  const { printers, skipped } = desktopPrinters(await farmPrinterList(instanceUserId, access));
  const { token, tokenId } = await replaceLabelledKey(actor.id, label, scope);
  await writeConnection(dir, {
    url: desktopFarmUrl(), key: token, scope, label, token_id: tokenId, actor_id: actor.id,
    by: actor.email || null, printers, skipped, at: new Date().toISOString()
  });
  return { pending: true, scope, printers, skipped };
}

// The farm's printers as the Slice dialog offers them: each with the OrcaSlicer printer it is (the system preset its
// "<name> - OpenPrintHQ Farm" printer inherits, orcaslicer.js) and the name of that printer in the person's
// OrcaSlicer, so the dialog can pick the person's own printer profile (synced through their Orca Cloud account) and
// fall back to OrcaSlicer's own. Printers OrcaSlicer has no profile for come back as skipped, named, so the dialog
// can say why it cannot slice for them.
app.get('/api/slicer/printers', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  try {
    const list = await farmPrinterList(user.id, await printerAccess(req, user));
    const byId = new Map(list.map((p) => [p.id, p]));
    const { printers, skipped } = desktopPrinters(list);
    const shape = (p) => {
      const src = byId.get(p.id) || {};
      return { ...p, model: src.model ?? null, connection_type: src.connection_type ?? null };
    };
    return { printers: printers.map(shape), skipped: skipped.map(shape) };
  } catch (e) {
    return reply.code(502).send({ error: e.message || String(e) });
  }
});

// The add-on for OrcaSlicer on a computer, declared for this farm's address.
app.get('/api/slicer/addon', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const src = await addonSource();
  if (!src || !PUBLIC_URL) return reply.code(404).send({ error: 'this farm has no OrcaSlicer add-on to offer' });
  reply.header('content-type', 'text/x-python; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="${ADDON_FILE_NAME}"`);
  reply.header('cache-control', 'no-store');
  return addonFor(src, PUBLIC_URL);
});

// A key for the add-on on a computer: shown once; making a new one revokes the last.
app.post('/api/slicer/addon-key', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (!PUBLIC_URL) return reply.code(503).send({ error: 'OPHQ_PUBLIC_URL is not set' });
  const { token } = await replaceLabelledKey(actorOf(user).id, ADDON_KEY_LABEL, 'control');
  req.log.info({ userId: actorOf(user).id }, 'OrcaSlicer add-on key minted');
  return { url: PUBLIC_URL, api_key: token, scope: 'control' };
});

// Connect OrcaSlicer in the browser to the farm. It takes the connection when OrcaSlicer is not running (closing
// it is enough: the desktop opens it again, connected).
app.post('/api/slicer/desktop-connect', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const { settings, dir } = desktopDirFor(req);
  if (!DESKTOP_URL || !settings.inbox) return reply.code(404).send({ error: 'there is no OrcaSlicer desktop here' });
  if (!dir) return reply.code(409).send({ error: 'no OrcaSlicer desktop of yours to connect' });
  // Everyone who opens the shared desktop sends with the key made here, so whoever connects it can do what it does.
  if (!settings.perPerson && !(await rightsOf(req, user)).includes('control')) return reply.code(403).send({ error: whyNot(['control'], await hasNoPrinters(req, user)), needs: ['control'] });
  try {
    const out = await connectDesktop(dir, settings.perPerson, actorOf(user), user.id, await printerAccess(req, user));
    dbg('slicer', 'OrcaSlicer desktop connection written', { userId: actorOf(user).id, shared: !settings.perPerson, printers: out.printers.length });
    return out;
  } catch (e) {
    return reply.code(502).send({ error: e.message || String(e) });
  }
});

// The shared desktop comes connected: at start, when it has never had a connection, the owner's account connects
// it. A person's own desktop is connected by that person, from the Slice page.
async function connectSharedDesktopOnce(log) {
  const settings = desktopSettings();
  if (!DESKTOP_URL || !DESKTOP_PRINTHOST || !settings.inbox || settings.perPerson) return;
  const dir = inboxFor(settings, null);
  const now = await desktopConnection(dir).catch(() => null);
  if (!dir || !now || now.connected || now.pending) return;
  const ownerId = await getOwnerUserId();
  const owner = ownerId ? await getUserById(ownerId) : null;
  if (!owner) return;
  try {
    const out = await connectDesktop(dir, false, owner, owner.id, 'all');
    log.info({ printers: out.printers.length, skipped: out.skipped.length }, 'shared OrcaSlicer desktop connected to the farm');
  } catch (e) {
    log.warn({ err: e.message }, 'shared OrcaSlicer desktop not connected yet');
  }
}

// OpenPrintHQ Link's printers (B48, link.js), for the add-printer page: what a scan from here cannot find when
// the farm runs away from its printers. Owners only, as adding printers is.
app.get('/api/link/printers', async (req, reply) => {
  const user = await requireOwner(req, reply); if (!user) return;
  if (!linkConfigured()) return { enabled: false, printers: [] };
  try {
    return await fetchLinkPrinters();
  } catch (e) {
    return reply.code(502).send({ error: 'OpenPrintHQ Link did not answer: ' + (e.message || e) });
  }
});

// ---- print host (OctoPrint-compatible) ----------------------------------
// A containerised slicer needs somewhere to send a finished plate. Rather than
// giving it LAN access and printer credentials, it uploads here and OpenPrintHQ
// dispatches through the connector as it does for anything else.
//
// The protocol is OctoPrint's upload API, because every slicer worth supporting
// already speaks it: OrcaSlicer, PrusaSlicer and Cura all ship an OctoPrint
// host type. That buys the whole feature with no plugin and no slicer patch.
//
// Auth is a per-user bearer token in X-Api-Key, made on the Slice tab. It carries no printer secrets: the worst a stolen
// token can do is add a job to the owner's own queue.
async function printHostUser(req, reply) {
  const key = req.headers['x-api-key'] ||
    (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  if (!key) { reply.code(401).send({ error: 'missing API key' }); return null; }
  const who = await resolvePrintHostToken(String(key).trim());
  if (!who) { reply.code(401).send({ error: 'invalid or expired API key' }); return null; }
  // An API key keeps to its scope here too: a read or a feed key looks, and only submit and control send work.
  if (who.kind === 'api' && (who.scope === 'feed' || (req.method !== 'GET' && who.scope === 'read'))) {
    reply.code(403).send({ error: `this key's scope is ${who.scope}; this needs submit`, needs: 'submit' }); return null;
  }
  if (!(await keyMayDo(req, reply, who))) return null;
  who.access = await printerAccessForUserId(who.userId);
  const scoped = req.params?.pid;
  if (scoped !== undefined && !allows(who.access, scoped)) { reply.code(404).send({ error: 'printer not found' }); return null; }
  return who;
}

// A print host can be addressed generically (/printhost) or scoped to one
// printer (/printhost/p/<id>). Slicers store the host as a plain URL inside a
// machine preset, so putting the target in the PATH is what lets one preset per
// printer exist without inventing a protocol field or a token per machine.
// Generic stays the "let the scheduler choose" host it has always been.
function scopedPrinterId(req) {
  const raw = req.params?.pid;
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// The printers a slicer session should offer as machines. Deliberately thin:
// enough to build a preset and label it, nothing about credentials or routing.
// The session matches `model` against the stock presets in its OWN slicer
// build, which is the only place that knows what presets exist.
async function printHostPrinters(req, reply) {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  try {
    const r = await fetch(base + '/api/v1/printers/', { headers: { accept: 'application/json' } });
    if (!r.ok) return reply.code(502).send({ error: 'engine rejected the listing' });
    const d = await r.json();
    const arr = Array.isArray(d) ? d : (d.printers || d.items || []);
    return {
      host: PUBLIC_URL + '/printhost',
      printers: arr.filter((pr) => pr.is_active !== false && allows(who.access, pr.id)).map((pr) => ({
        id: pr.id,
        name: pr.name,
        model: pr.model || null,
        connection_type: pr.connection_type || null,
        nozzle_count: pr.nozzle_count ?? 1,
        print_host: PUBLIC_URL + '/printhost/p/' + pr.id
      }))
    };
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
}
app.get('/printhost/printers', printHostPrinters);

// Slicers probe this to decide whether the host is real before offering Send.
// Returning OctoPrint's shape is what makes the connection test pass.
const printHostVersion = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  // The last part is for PrusaLink: send the bare file with PUT.
  return { api: '0.1', server: '1.3.10', text: 'OctoPrint 1.3.10 (OpenPrintHQ)', capabilities: { 'upload-by-put': true } };
};
app.get('/printhost/api/version', printHostVersion);
app.get('/printhost/p/:pid/api/version', printHostVersion);

// PrusaSlicer/Orca also probe this one on some host types.
const printHostSettings = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  return { feature: { sdSupport: false }, webcam: { flipH: false, flipV: false } };
};
app.get('/printhost/api/settings', printHostSettings);
app.get('/printhost/p/:pid/api/settings', printHostSettings);

// ---- library access for a slicer session ---------------------------------
// The file dialog inside a containerised slicer sees the container filesystem,
// not the user's machine, so a model has to get in somehow. These let a session
// pull from the user's OpenPrintHQ library using the token it already holds,
// which closes the other half of the loop: models in, plates out.

const printHostFiles = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  try {
    const r = await fetch(base + '/api/v1/library/files', { headers: { accept: 'application/json' } });
    const text = await r.text();
    if (!r.ok) return reply.code(502).send({ error: 'engine rejected the listing' });
    const d = text ? JSON.parse(text) : [];
    const arr = Array.isArray(d) ? d : (d.files || d.items || []);
    // Only what a slicer needs to choose a file. The library carries more.
    return arr.map((f) => ({
      id: f.id ?? f.file_id,
      name: f.name ?? f.filename,
      size: f.size ?? f.file_size ?? null
    })).filter((f) => f.id != null);
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
};
app.get('/printhost/files', printHostFiles);
app.get('/printhost/p/:pid/files', printHostFiles);

const printHostDownload = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  const id = encodeURIComponent(String(req.params.id));
  try {
    const r = await fetch(base + '/api/v1/library/files/' + id + '/download');
    if (!r.ok) return reply.code(r.status === 404 ? 404 : 502).send({ error: 'file not available' });
    reply.code(200);
    for (const h of ['content-type', 'content-disposition', 'content-length']) {
      const v = r.headers.get(h);
      if (v) reply.header(h, v);
    }
    return reply.send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
};
app.get('/printhost/files/:id/download', printHostDownload);
app.get('/printhost/p/:pid/files/:id/download', printHostDownload);

const printHostUpload = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  if (!Buffer.isBuffer(req.body)) {
    return reply.code(400).send({ error: 'expected a multipart upload' });
  }
  const ct = req.headers['content-type'] || '';

  // Hand the multipart body to the engine library untouched, exactly as the web
  // uploader does, so there is one upload path rather than two that can drift.
  let uploaded;
  try {
    const res = await fetch(base + '/api/v1/library/files', {
      method: 'POST',
      headers: { 'content-type': ct, accept: 'application/json' },
      body: req.body
    });
    const text = await res.text();
    if (!res.ok) {
      req.log.error({ status: res.status, text: text.slice(0, 300) }, 'print-host upload rejected by engine');
      return reply.code(502).send({ error: 'engine rejected the upload' });
    }
    uploaded = text ? JSON.parse(text) : {};
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }

  const fileId = uploaded.id ?? uploaded.file_id ?? uploaded?.file?.id ?? null;
  const name = uploaded.name ?? uploaded.filename ?? 'upload';

  // OctoPrint clients set print=true to mean "and start it". We treat that as
  // "queue it" rather than "print right now": the scheduler owns dispatch, and a
  // slicer has no idea which printer is free or whether one is mid-job.
  // The `print` field is an ordinary multipart part and clients are free to put
  // it AFTER the file, so scanning a prefix of the body would miss it. Parse the
  // part itself, on a latin1 view so binary payloads cannot corrupt the search.
  const wantsPrint = (() => {
    const m = /name="(print|select)"\r?\n\r?\n([^\r\n]*)/i.exec(
      req.body.toString('latin1')
    );
    return !!m && /^(true|1|yes)$/i.test(m[2].trim());
  })();

  // A scoped host pins the job to its printer; the generic host leaves it
  // unassigned for the scheduler, which is what it has always done.
  const printerId = scopedPrinterId(req) ?? (isAll(who.access) ? null : onlyPrinter(who.access));
  let queued = false, queueError = null;
  if (fileId && wantsPrint && !printerId && !isAll(who.access)) queueError = 'choose one of your printers for this job';
  else if (fileId && wantsPrint) {
    try {
      const qr = await fetch(base + '/api/v1/library/files/add-to-queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(printerId ? { file_ids: [fileId], printer_id: printerId }
                                       : { file_ids: [fileId] })
      });
      const qj = await qr.json().catch(() => ({}));
      if (qr.ok && !(qj?.errors?.length)) queued = true;
      else queueError = qj?.errors?.[0]?.error || ('queue rejected (' + qr.status + ')');
    } catch (e) { queueError = e.message; }
  }
  if (queueError) req.log.warn({ fileId, printerId, queueError }, 'print-host queue failed');

  // OctoPrint's documented 201 response shape. Slicers parse `done`.
  reply.code(201);
  return {
    done: true,
    files: {
      local: { name, path: name, origin: 'local' }
    },
    openprinthq: { file_id: fileId, queued, queue_error: queueError, printer_id: printerId }
  };
};
app.post('/printhost/api/files/local', printHostUpload);
app.post('/printhost/p/:pid/api/files/local', printHostUpload);

// PrusaLink beside it (prusalink.js), at the same address with the same key. PrusaSlicer offers nothing else for a Prusa
// printer. "Print after upload" queues, as above.
const printHostStorage = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  return STORAGE;
};
app.get('/printhost/api/v1/storage', printHostStorage);
app.get('/printhost/p/:pid/api/v1/storage', printHostStorage);

const printHostPut = async (req, reply) => {
  const name = fileName(req.params['*']);
  if (!name || !Buffer.isBuffer(req.body)) {
    const who = await printHostUser(req, reply); if (!who) return;
    return reply.code(400).send({ title: 'Upload', text: 'expected a file with a name' });
  }
  const form = asForm(name, req.body, wantsPrint(req.headers['print-after-upload']));
  req.headers = { 'content-type': form.type };        // added to the request's own
  req.body = form.body;
  return printHostUpload(req, reply);
};
app.put('/printhost/api/v1/files/:storage/*', printHostPut);
app.put('/printhost/p/:pid/api/v1/files/:storage/*', printHostPut);

// A Moonraker-compatible upload endpoint, sitting beside the OctoPrint one.
//
// Same reasoning as /printhost/api/files/local: speak a protocol the tool
// already implements rather than asking the tool to learn ours. GyroidVault
// (and anything else that can target Klipper) sends a plate here believing it
// is talking to Moonraker, and it lands in the queue like any other job.
//
// Auth is the same per-user print-host token, presented as X-Api-Key, which is
// exactly what Moonraker clients already send.
const printHostUploadMoonraker = async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  if (!Buffer.isBuffer(req.body)) {
    return reply.code(400).send({ error: 'expected a multipart upload' });
  }

  let uploaded;
  try {
    const res = await fetch(base + '/api/v1/library/files', {
      method: 'POST',
      headers: { 'content-type': req.headers['content-type'] || '', accept: 'application/json' },
      body: req.body
    });
    const text = await res.text();
    if (!res.ok) {
      req.log.error({ status: res.status, text: text.slice(0, 300) }, 'moonraker upload rejected by engine');
      return reply.code(502).send({ error: 'engine rejected the upload' });
    }
    uploaded = text ? JSON.parse(text) : {};
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }

  const fileId = uploaded.id ?? uploaded.file_id ?? uploaded?.file?.id ?? null;
  const name = uploaded.name ?? uploaded.filename ?? 'upload';

  // Moonraker's "print=true" means start now. We queue instead, for the same
  // reason the OctoPrint route does: the scheduler owns dispatch and the caller
  // has no idea which printer is free or whether one is mid-job. Scanned from a
  // latin1 view so a binary payload cannot corrupt the search, and the field may
  // legitimately appear after the file part.
  const wantsPrint = (() => {
    const m = /name="print"\r?\n\r?\n([^\r\n]*)/i.exec(req.body.toString('latin1'));
    return !!m && /^(true|1|yes)$/i.test(m[1].trim());
  })();

  const printerId = scopedPrinterId(req) ?? (isAll(who.access) ? null : onlyPrinter(who.access));
  let queued = false, queueError = null;
  if (fileId && wantsPrint && !printerId && !isAll(who.access)) queueError = 'choose one of your printers for this job';
  else if (fileId && wantsPrint) {
    try {
      const qr = await fetch(base + '/api/v1/library/files/add-to-queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(printerId ? { file_ids: [fileId], printer_id: printerId }
                                       : { file_ids: [fileId] })
      });
      const qj = await qr.json().catch(() => ({}));
      if (qr.ok && !(qj?.errors?.length)) queued = true;
      else queueError = qj?.errors?.[0]?.error || ('queue rejected (' + qr.status + ')');
    } catch (e) { queueError = e.message; }
  }
  if (queueError) req.log.warn({ fileId, printerId, queueError }, 'moonraker print-host queue failed');

  // Moonraker's documented response shape. Clients parse item.path and, when
  // they asked to print, print_started. Reporting print_started for a QUEUED job
  // would be a lie the client acts on, so it reflects the queue result.
  reply.code(201);
  return {
    item: { path: name, root: 'gcodes' },
    print_started: queued,
    action: 'create_file',
    openprinthq: { file_id: fileId, queued, queue_error: queueError, printer_id: printerId }
  };
};
app.post('/printhost/server/files/upload', printHostUploadMoonraker);
app.post('/printhost/p/:pid/server/files/upload', printHostUploadMoonraker);

// NFC tag writer (desktop app next to a USB reader). Lives under /printhost so
// it inherits the forward-auth exemption; accepts user-minted access keys only.
registerTagWriterRoutes(app, {
  secret: SESSION_SECRET,
  resolveToken: resolvePrintHostToken,
  getInstance: getInstanceForUser,
  engineBase,
  publicUrl: PUBLIC_URL,
  may: keyMayDo
});

// Filament specs for that workflow come from GenFilament, which has no auth of
// its own and is not on the public edge, so it is reached only through here.
// OPHQ_GENFILAMENT_API_URL is the BROWSER path (a relative /genfilament-api
// handled by the edge, with forward-auth in front). Server to server needs a
// real origin, so that is its own variable and a relative value is ignored
// here rather than being turned into a request that leaves and re-enters.
const GENFILAMENT_ORIGIN = (() => {
  const explicit = (process.env.OPHQ_GENFILAMENT_API_ORIGIN || '').trim();
  if (explicit) return explicit;
  const shared = (process.env.OPHQ_GENFILAMENT_API_URL || '').trim();
  return /^https?:\/\//i.test(shared) ? shared : '';
})();
// The public side of a tag: what a phone gets when it scans one, with no
// session. Lives under /api/pub/ because that prefix is already exempt from
// forward-auth at both edges.
registerTagPageRoutes(app, {
  listInstances: listAllInstances,
  engineBase,
  secret: SESSION_SECRET,
  genFilamentBase: GENFILAMENT_ORIGIN
});

registerGenFilamentRoutes(app, {
  requireUser: accessKeyUser(resolvePrintHostToken, keyMayDo),
  baseUrl: GENFILAMENT_ORIGIN
});

// ---- the farm's own filaments: the Filaments page, Bambu's cloud and the slicer (filament-routes.js) ----
// The hub reads them with its API key, for the desktop app.
const filaments = registerFilamentRoutes(app, {
  pool,
  requireUser: (req, reply) => callerFor(req, reply, req.method === 'GET' ? 'read' : 'control'),
  actorName: (user) => actorOf(user)?.email || null,
  engineOf: async (userId) => engineBase(await getInstanceForUser(userId)),
  printersOf: (userId) => farmPrinterList(userId, ALL),
  presetOf: orcaPrinterPreset,
  slicerUrl: SLICER_URL,
  library: filamentLibrary({ log: (m) => app.log.warn(m) }),
  log: app.log
});

// ---- tenant object storage ----------------------------------------------
// Provisioned on first use: a bucket and a key scoped to it, per tenant.
//
// Only provisioning and accounting happen here. Clients that need to move bytes
// ask for a presigned URL and talk to the object store DIRECTLY. Bulk data must
// never be proxied through this service, which may be running off-site.
//
// The bucket's access key is created here and never leaves: it is persisted so
// this service can sign on a tenant's behalf, and no client ever sees it.
async function ensureStorageFor(user, req) {
  let row = await getTenantStorage(user.id);
  if (!row) {
    const s = await ensureTenantStorage(user.id, user.email, defaultQuotaBytes());
    await setTenantStorage(user.id, s);
    req.log.info({ userId: user.id, bucket: s.bucket }, 'provisioned tenant storage');
    row = await getTenantStorage(user.id);
  }
  // An engine created before this tenant had storage carries no bucket mount,
  // and nothing else would ever add one. Idempotent and fire-and-forget: it
  // inspects first and returns untouched in the normal case, so the common path
  // costs one docker inspect and the request never waits on a recreate.
  const inst = await getInstanceForUser(user.id).catch(() => null);
  if (inst?.subdomain) {
    ensureEngineBucketMount(user.id, inst.subdomain)
      .then((r) => { if (r.changed) req.log.info({ userId: user.id, backup: r.backup }, 'engine recreated with bucket mount'); })
      .catch((e) => req.log.warn({ err: e.message }, 'bucket mount reconcile failed'));
    ensureVault(user.id, inst.subdomain, user.email)
      .then((r) => { if (r.changed) req.log.info({ userId: user.id }, 'tenant library provisioned'); })
      .catch((e) => req.log.warn({ err: e.message }, 'library reconcile failed'));
  }
  return row;
}

app.get('/api/storage', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (!garageConfigured()) return { configured: false };
  try {
    const row = await ensureStorageFor(user, req);
    const u = await storageUsage(row.bucket).catch(() => null);
    return {
      configured: true,
      bucket: row.bucket,
      quotaBytes: row.quota_bytes == null ? null : Number(row.quota_bytes),
      usedBytes: u?.bytes ?? null,
      objects: u?.objects ?? null,
      overQuota: u?.overQuota ?? false
    };
  } catch (e) {
    req.log.error({ err: e.message }, 'tenant storage lookup failed');
    reply.code(502).send({ error: e.message });
  }
});

// A short-lived, single-object URL for a client that will talk to the object
// store directly. Bulk never passes through here.
//
// This replaces handing out the bucket's access key. That was a standing
// credential: readable from devtools, valid until rotated, usable outside the
// app entirely, and impossible to revoke for one session without breaking the
// tenant. A presigned URL is scoped to one method and one key and expires in
// minutes, and the secret stays server-side.
//
// Which endpoint gets signed depends on where the caller sits. A browser is
// off-site and gets the public name; a slicer session or the engine is on the
// same network as the store and gets the LAN address, so a plate does not
// hairpin out to the internet and back.
// Shared by the signed-in path below and by the token-authenticated one under
// /api/pub/v1. One implementation deliberately: the two callers differ only in
// how the user was established, and a second copy is how a validation rule ends
// up applying to browsers but not to the browser extension.
async function presignForUser(user, req, reply) {
  if (!garageConfigured()) { reply.code(503).send({ error: 'object storage not configured' }); return; }

  const method = String(req.body?.method || 'PUT').toUpperCase();
  if (!['GET', 'PUT', 'HEAD', 'DELETE'].includes(method)) {
    return reply.code(400).send({ error: 'unsupported method' });
  }
  const key = String(req.body?.key || '').replace(/^\/+/, '');
  // Traversal is meaningless to S3, which has no directories, but a key
  // containing .. is almost certainly a client bug and is worth refusing
  // rather than silently creating an object with a confusing name.
  if (!key || key.length > 1024 || key.split('/').includes('..')) {
    return reply.code(400).send({ error: 'invalid object key' });
  }

  try {
    const row = await ensureStorageFor(user, req);
    // Where the caller sits decides which address gets signed. Three places,
    // not two: off-site browsers, slicer sessions on their own VLAN, and the
    // engine container beside this service. See garage.js for why.
    const scope = String(req.body?.scope || 'public');
    if (!['public', 'lan', 'engine'].includes(scope)) {
      return reply.code(400).send({ error: 'unknown scope' });
    }
    const endpoint = scope === 'lan' ? s3EndpointLan()
      : scope === 'engine' ? s3EndpointEngine()
      : s3EndpointPublic();
    const signed = presign({
      method,
      endpoint,
      // The prefix only exists for the public edge; internal callers reach the
      // store directly and would sign a path it never sees.
      pathPrefix: scope === 'public' ? s3PathPrefix() : '',
      bucket: row.bucket,
      key,
      accessKeyId: row.access_key_id,
      secretAccessKey: row.secret_key,
      region: s3Region(),
      expiresIn: presignTtl()
    });
    req.log.info({ userId: user.id, bucket: row.bucket, method, scope }, 'presigned object url');
    return { url: signed.url, method: signed.method, expiresAt: signed.expiresAt, bucket: row.bucket, key };
  } catch (e) {
    req.log.error({ err: e.message }, 'presign failed');
    reply.code(502).send({ error: e.message });
  }
}

app.post('/api/storage/presign', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return await presignForUser(user, req, reply);
});

// Ask the engine to re-index the mounted bucket folder.
//
// The store is written directly by the browser, so nothing tells the engine a
// new object exists: it indexes on scan, not on open. Without this an upload
// lands correctly and stays invisible until something else triggers a scan.
async function rescanForUser(userId, reply) {
  const inst = await getInstanceForUser(userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  try {
    const r = await fetch(base + '/api/v1/library/folders', { headers: { accept: 'application/json' } });
    if (!r.ok) return reply.code(502).send({ error: 'engine rejected the listing' });
    const d = await r.json().catch(() => []);
    const arr = Array.isArray(d) ? d : (d.folders || d.items || []);
    const folder = arr.find((f) => f?.is_external);
    // Not an error: a deployment without the bucket mount has no such folder,
    // and the caller should carry on rather than surface a failure.
    if (!folder) return { scanned: false, reason: 'no external folder' };
    const sr = await fetch(`${base}/api/v1/library/folders/${folder.id}/scan`, { method: 'POST' });
    if (!sr.ok) return reply.code(502).send({ error: 'scan failed' });
    // The tenant library is a separate index over the same bucket and is also
    // blind to a write made from outside it.
    if (vaultEnabled() && inst?.subdomain) vaultScan(inst.subdomain).catch(() => {});
    return { scanned: true, folderId: folder.id, ...(await sr.json().catch(() => ({}))) };
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
}

// Copy or move an object inside the tenant's bucket.
//
// Server-side, using the store's own CopyObject. The alternative, reading the
// object out and writing it back, moves every byte through here for something
// the store does internally: renaming a 400 MB plate would become 800 MB of
// traffic. Doing it in the browser would be worse again.
//
// A move is a copy followed by a delete, in that order, because the reverse
// loses the file if the second step fails. A failed copy leaves the original
// untouched, which is the right way round to fail.
app.post('/api/storage/copy', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (!garageConfigured()) { reply.code(503).send({ error: 'object storage not configured' }); return; }

  const clean = (v) => String(v || '').replace(/^\/+/, '');
  const from = clean(req.body?.from);
  const to = clean(req.body?.to);
  const move = req.body?.move === true;
  for (const k of [from, to]) {
    if (!k || k.length > 1024 || k.split('/').includes('..')) {
      return reply.code(400).send({ error: 'invalid object key' });
    }
  }
  if (from === to) return { copied: false, reason: 'same key' };

  try {
    const row = await ensureStorageFor(user, req);
    const endpoint = s3EndpointEngine();
    const creds = {
      endpoint, bucket: row.bucket,
      accessKeyId: row.access_key_id, secretAccessKey: row.secret_key, region: s3Region()
    };
    // The copy source is bucket-qualified and URL-encoded by the same rules as
    // a key in the path, or a name with a space signs correctly and copies the
    // wrong object.
    const src = '/' + row.bucket + '/' + from.split('/').map(encodeURIComponent).join('/');
    const put = signedRequest({ ...creds, method: 'PUT', key: to, headers: { 'x-amz-copy-source': src } });
    const cp = await fetch(put.url, { method: put.method, headers: put.headers });
    if (!cp.ok) {
      const body = (await cp.text()).slice(0, 300);
      req.log.error({ status: cp.status, body }, 'object copy failed');
      return reply.code(502).send({ error: `the object store refused the copy (${cp.status})` });
    }

    let deleted = false;
    if (move) {
      const del = signedRequest({ ...creds, method: 'DELETE', key: from });
      const dr = await fetch(del.url, { method: del.method, headers: del.headers });
      // The copy already succeeded, so a failed delete leaves a duplicate
      // rather than losing anything. Report it instead of failing the request.
      deleted = dr.ok || dr.status === 404;
      if (!deleted) req.log.warn({ status: dr.status, from }, 'move copied but did not delete');
    }

    await rescanForUser(user.id, reply).catch(() => {});
    return { copied: true, moved: move && deleted, from, to };
  } catch (e) {
    req.log.error({ err: e.message }, 'object copy failed');
    return reply.code(502).send({ error: 'object storage unreachable: ' + e.message });
  }
});

app.post('/api/storage/rescan', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return await rescanForUser(user.id, reply);
});

// ---- token-authenticated ingest (browser extension) ----------------------
// Same two operations as the signed-in routes above, reached with a print-host
// token instead of an Authentik session, so something that is not a browser tab
// can put a file in the user's library.
//
// Under /api/pub/ because that prefix is the one the edge exempts from
// forward-auth. That is not a naming preference: anywhere else, Authentik
// intercepts the request and the token is never seen.
//
// Bulk still does not pass through here. The caller gets a presigned URL and
// PUTs the bytes to the object store directly, exactly as the web uploader
// does, which is the whole reason this is two small JSON calls rather than a
// file upload endpoint.

// Which ingest path this deployment supports, so a client does not have to
// guess. Without object storage the library is the engine's own, and the
// OctoPrint-compatible upload endpoint is the way in.
app.get('/api/pub/v1/ingest/capabilities', async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const inst = await getInstanceForUser(who.userId).catch(() => null);
  return {
    storage: garageConfigured(),
    printhost: true,
    instance: inst?.subdomain || null,
    // Advisory only. The store enforces the real limit; this lets a client fail
    // a 900 MB file early rather than after uploading it.
    maxObjectBytes: 2 * 1024 * 1024 * 1024
  };
});

// Attach provenance to a model the extension just uploaded.
//
// Creator, licence and source page are known at exactly one moment: while the
// extension is standing on the listing that has them. They cannot be recovered
// afterwards from the files, so they are worth a round trip now.
//
// This lands in the library's custom_meta rather than in new columns. The
// library is a fork we keep merging upstream into, and every column added here
// is a conflict carried forever; custom_meta is a JSON blob upstream already
// maintains.
//
// The model does not exist yet when this is called: the objects were written
// straight to the store, and only a scan turns a folder into a model. So this
// asks for a scan and then waits for the row to appear, rather than failing on
// a race it created itself.
app.post('/api/pub/v1/ingest/metadata', async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  if (!vaultEnabled()) return reply.code(503).send({ error: 'tenant library not configured' });
  const inst = await getInstanceForUser(who.userId);
  if (!inst?.subdomain) return reply.code(409).send({ error: 'no instance for this account' });

  const folder = String(req.body?.folder || '').replace(/^\/+|\/+$/g, '');
  if (!folder) return reply.code(400).send({ error: 'folder is required' });

  const str = (v) => (typeof v === 'string' ? v.slice(0, 512) : undefined);
  const meta = {
    creator: str(req.body?.creator),
    license: str(req.body?.license),
    source_site: str(req.body?.source_site)
  };
  const sourceUrl = str(req.body?.source_url);
  for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
  if (Object.keys(meta).length === 0 && !sourceUrl) return { attached: false, reason: 'nothing to attach' };

  const base = vaultBase(inst.subdomain);
  const headers = { ...vaultServiceHeaders(), 'content-type': 'application/json' };
  await joinVaultNetwork(inst.subdomain).catch(() => {});

  try {
    await fetch(base + '/api/library/scan', { method: 'POST', headers: vaultServiceHeaders() }).catch(() => {});

    // Six tries over about half a minute. A scan of a large library takes a
    // while, and giving up immediately would lose the metadata for exactly the
    // libraries where it is most useful.
    let model = null;
    for (let i = 0; i < 6 && !model; i++) {
      if (i) await new Promise((r) => setTimeout(r, 5000));
      const res = await fetch(base + '/api/models?limit=500', { headers: vaultServiceHeaders() });
      if (!res.ok) continue;
      const d = await res.json();
      model = (d.models || []).find((m) =>
        (m.library_path || '').replace(/^\/library\/?/, '').replace(/\/+$/, '') === folder) || null;
    }
    if (!model) return reply.code(404).send({ error: 'no model for that folder yet' });

    const full = await (await fetch(`${base}/api/models/${model.id}`, { headers: vaultServiceHeaders() })).json();
    let existing = {};
    try { existing = typeof full.custom_meta === 'string' ? JSON.parse(full.custom_meta || '{}') : (full.custom_meta || {}); } catch { /* keep {} */ }

    // Merge, and do not overwrite anything a person has already typed in.
    const merged = { ...meta, ...existing };
    const body = { custom_meta: merged };
    if (sourceUrl && !full.source_url) body.source_url = sourceUrl;

    const up = await fetch(`${base}/api/models/${model.id}`, { method: 'PUT', headers, body: JSON.stringify(body) });
    if (!up.ok) return reply.code(502).send({ error: `the library refused the update (${up.status})` });
    return { attached: true, modelId: model.id };
  } catch (e) {
    req.log.error({ err: e.message }, 'ingest metadata failed');
    return reply.code(502).send({ error: 'library unreachable: ' + e.message });
  }
});

app.post('/api/pub/v1/storage/presign', async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  const user = await getUserByEmail(who.email);
  if (!user) return reply.code(401).send({ error: 'invalid API key' });
  return await presignForUser(user, req, reply);
});

app.post('/api/pub/v1/storage/rescan', async (req, reply) => {
  const who = await printHostUser(req, reply); if (!who) return;
  return await rescanForUser(who.userId, reply);
});

// ---- admin: quotas -------------------------------------------------------
app.get('/api/admin/storage', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const rows = await listTenantStorage();
  const out = [];
  for (const r of rows) {
    const u = await storageUsage(r.bucket).catch(() => null);
    out.push({
      userId: r.user_id, email: r.email, bucket: r.bucket,
      quotaBytes: r.quota_bytes == null ? null : Number(r.quota_bytes),
      usedBytes: u?.bytes ?? null, objects: u?.objects ?? null,
      overQuota: u?.overQuota ?? false
    });
  }
  return { defaultQuotaBytes: defaultQuotaBytes(), tenants: out };
});

app.put('/api/admin/storage/:userId/quota', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const userId = Number(req.params.userId);
  const raw = req.body?.quotaBytes;
  // null is meaningful: it removes the limit rather than setting it to zero.
  const quota = raw === null ? null : Number(raw);
  if (quota !== null && (!Number.isFinite(quota) || quota < 0)) {
    return reply.code(400).send({ error: 'quotaBytes must be a non-negative number, or null for unlimited' });
  }
  const row = await getTenantStorage(userId);
  if (!row) return reply.code(404).send({ error: 'no storage provisioned for that account' });
  try {
    await setBucketQuota(row.bucket_id, quota);
    await setTenantQuota(userId, quota);
    req.log.info({ userId, quota }, 'tenant storage quota changed');
    const u = await storageUsage(row.bucket).catch(() => null);
    return { userId, bucket: row.bucket, quotaBytes: quota, usedBytes: u?.bytes ?? null };
  } catch (e) {
    reply.code(502).send({ error: e.message });
  }
});

app.get('/api/admin/storage/health', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  if (!garageConfigured()) return { configured: false };
  try { return { configured: true, ...(await storageHealth()) }; }
  catch (e) { reply.code(502).send({ error: e.message }); }
});

// ---- health -------------------------------------------------------------
app.get('/api/health', async () => ({ ok: true, service: 'control-plane', ts: Date.now() }));

// ---- auth ---------------------------------------------------------------
// Production: Authentik OIDC. Wiring tracked as a Gitea issue.
app.get('/api/auth/login', async (req, reply) => {
  if (!process.env.OIDC_ISSUER) {
    return reply.code(501).send({ error: 'SSO (Authentik OIDC) not configured yet. Use dev sign-in.' });
  }
  // TODO: begin OIDC authorization-code flow with PKCE.
  return reply.code(501).send({ error: 'OIDC flow not implemented yet' });
});

app.post('/api/auth/dev-login', async (req, reply) => {
  if (!ALLOW_DEV_LOGIN) {
    return reply.code(403).send({ error: 'dev sign-in is disabled — use SSO' });
  }
  if (DEV_LOGIN_SECRET && req.headers['x-ophq-dev-login'] !== DEV_LOGIN_SECRET) {
    return reply.code(403).send({ error: 'dev sign-in requires a valid test key' });
  }
  const email = (req.body?.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return reply.code(400).send({ error: 'valid email required' });
  }
  const user = await upsertUser(email);
  setSession(reply, user.email);
  return { ok: true, user: { id: user.id, email: user.email } };
});

app.post('/api/auth/logout', async (req, reply) => {
  reply.clearCookie(COOKIE, { path: '/' });
  return { ok: true };
});

// ---- account ------------------------------------------------------------
app.get('/api/me', async (req, reply) => {
  if (presentedKey(req)) {
    const got = await keyCaller(req, reply, 'read', { resolveToken: resolvePrintHostToken, getUser: getUserById });
    if (!got) return;
    req.apiKey = got.key;
    return { id: got.user.id, email: got.user.email, displayName: got.user.display_name, role: 'user', isOwner: false,
             hasAccount: true, apiKey: got.key, rights: await rightsOf(req, got.user) };
  }
  const email = currentEmail(req);
  if (!email) { reply.code(401).send({ error: 'not authenticated' }); return; }
  let user = await getUserByEmail(email);
  if (!user) user = await teamAutoAccount(req, email);
  if (!user) return { email, hasAccount: false, needsInvite: (await countUsers()) > 0 && !teamMode(), isOwner: false, role: 'guest', team: teamMode() };
  const owner = isOwner(req, user);
  const access = await printerAccess(req, user);
  return { id: user.id, email: user.email, displayName: user.display_name, role: owner ? 'owner' : 'user', isOwner: owner, hasAccount: true,
           team: teamMode(), printerAccess: isAll(access) ? 'all' : [...access], rights: await rightsOf(req, user) };
});

// ---- per-tenant log destination -----------------------------------------
// Scoped to the caller: a tenant configures where THEIR instance's logs go, and
// can only ever read or write their own row.
app.get('/api/settings/logging', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const log_url = await getUserLogSink(user.id);
  return { log_url: await credentialsHidden(req, user) ? withoutSecrets(log_url) : log_url };
});
app.put('/api/settings/logging', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const url = await setUserLogSink(user.id, (req.body || {}).log_url);
  setSink(`tenant:${user.id}`, url, { job: 'openprinthq-instance', scope: 'tenant', instance: String(user.id) });
  return { ok: true, log_url: url };
});

// ---- slicer preset compatibility ---------------------------------------
// Returns the process + filament preset names compatible with a printer preset,
// joined from the seeded slicer_compat table. The slice UI uses this to narrow
// its (otherwise ~1000-entry) preset pickers to the selected printer.
app.get('/api/slicer/compatible', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const printer = (req.query?.printer || '').toString().trim();
  if (!printer) return { process: [], filament: [] };
  try {
    return await getCompatiblePresets(printer);
  } catch (e) {
    req.log.error(e);
    return { process: [], filament: [] };
  }
});

// Engine image display derived from the running tier (OPHQ_ENGINE_IMAGE),
// so each environment shows its real engine tag (dev/test/prod).
const ENGINE_IMAGE = process.env.OPHQ_ENGINE_IMAGE || '';
const engineDisplay = (stored) => {
  const m = ENGINE_IMAGE.match(/:([^:/]+)$/);
  return m ? `openprinthq-engine:${m[1]}` : (stored || 'openprinthq-engine');
};

// ---- instance -----------------------------------------------------------
app.get('/api/instance', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const inst = await getInstanceForUser(user.id);
  if (!inst) return reply.code(404).send({ error: 'no-instance', status: 'not_provisioned' });
  return {
    status: inst.status, subdomain: inst.subdomain, dbName: inst.db_name,
    port: inst.port, engineVersion: engineDisplay(inst.engine_version),
    createdAt: inst.created_at, features: inst.features || {},
    genfilamentUrl: process.env.OPHQ_GENFILAMENT_URL || ''
  };
});

app.post('/api/instance/provision', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  try {
    const inst = await provisionForUser(user);
    return {
      status: inst.status, subdomain: inst.subdomain, dbName: inst.db_name,
      port: inst.port, engineVersion: engineDisplay(inst.engine_version), createdAt: inst.created_at,
      engine: inst.engine
    };
  } catch (e) {
    req.log.error(e);
    return reply.code(500).send({ error: 'provisioning failed: ' + e.message });
  }
});

// Real fleet stats, pulled live from the user's engine.
function asArray(x) {
  if (Array.isArray(x)) return x;
  if (x && typeof x === 'object') return x.printers || x.items || x.queue || x.results || [];
  return [];
}
app.get('/api/instance/stats', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const inst = await getInstanceForUser(user.id);
  const base = engineBase(inst);
  if (!base) return { printersOnline: 0, activeJobs: 0, queued: 0, successRate: null, printersTotal: 0 };
  try {
    const [printers, queue, pstats] = await Promise.all([
      fetch(base + '/api/v1/printers/').then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(base + '/api/v1/queue/').then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(base + '/api/v1/archives/stats').then(r => r.ok ? r.json() : null).catch(() => null)
    ]);
    const access = await printerAccess(req, user);
    const parr = filterPrinters(access, asArray(printers)), qarr = filterEngineAnswer(access, '/api/v1/queue/', asArray(queue));
    // The /printers/ list carries only static config — live state (connected,
    // printing) is only on the per-printer /status endpoint, so fetch those.
    const statuses = await Promise.all(
      parr.map(p => fetch(base + `/api/v1/printers/${p.id}/status`)
        .then(r => r.ok ? r.json() : null).catch(() => null))
    );
    const online = statuses.filter(s => s && s.connected).length;
    const active = statuses.filter(s => s && /print|run/i.test(String(s.state || ''))).length;
    const total = pstats?.total_prints ?? 0;
    return {
      printersTotal: parr.length,
      printersOnline: online,
      activeJobs: active,
      queued: qarr.length,
      totalPrints: total,
      successRate: total > 0 ? Math.round((pstats.successful_prints / total) * 100) : null
    };
  } catch {
    return { printersOnline: 0, activeJobs: 0, queued: 0, successRate: null, printersTotal: 0 };
  }
});

// Claim an OpenPrintHQ account for an already-authenticated identity (e.g. a
// social login). Invite-gated exactly like /api/pub/signup, so NO login method
// can create an account without an invite. Provisions the instance on success.
app.post('/api/instance/claim', async (req, reply) => {
  const email = currentEmail(req);
  if (!email) return reply.code(401).send({ error: 'not authenticated' });
  if (await getUserByEmail(email)) return reply.code(409).send({ error: 'account already exists' });
  const code = (req.body?.code || '').toString().trim();
  const bootstrap = (await countUsers()) === 0;
  let invite = null;
  if (!bootstrap) {
    if (!code) return reply.code(400).send({ error: 'an invite code is required' });
    invite = await getValidInvite(code);
    if (!invite) return reply.code(400).send({ error: 'invalid or expired invite code' });
    if (invite.email && invite.email.toLowerCase() !== email) return reply.code(400).send({ error: 'this invite is for a different email' });
  }
  const user = await upsertUser(email, vouched(req, 'x-authentik-name'));
  if (invite) await consumeInvite(code, user.id).catch(() => {});
  try { await provisionForUser(user); } catch (e) { req.log.error({ err: e.message }, 'provision after claim failed'); }
  return { ok: true, email, owner: bootstrap };
});

// ---- owner: admin (invites, users, instances, usage) --------------------
// Every route is requireOwner-gated, so non-owners can't even enumerate the tab.
app.get('/api/admin/summary', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return { isOwner: true, ownerGroup: OWNER_GROUP, authentik: authentikConfigured() };
});
app.get('/api/admin/invites', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return { invites: await listInvites() };
});
app.post('/api/admin/invites', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const b = req.body || {};
  return await createInvite(owner.id, { email: b.email, note: b.note, ttlDays: 2 });
});
app.delete('/api/admin/invites/:code', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  await revokeInvite(req.params.code);
  return { ok: true };
});
app.get('/api/admin/users', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return { users: await listUsers() };
});
// Deployment-wide settings (owner-only). `deployment_mode` is one of:
//   'local'  - printers are reached directly on the engine's own LAN; the Cloud
//              Client download + connectors UI are hidden.
//   'remote' - printers live on a different network reached via a Cloud Client
//              connector; add-printer is gated until a client pairs.
//   'both'   - both local and remote printers can be added.
// Legacy value 'cloud' is treated as 'remote'; anything else falls back to 'both'.
const DEPLOYMENT_MODES = ['local', 'remote', 'both'];
function normalizeDeploymentMode(v) {
  const m = String(v || '').toLowerCase();
  if (m === 'cloud') return 'remote';
  return DEPLOYMENT_MODES.includes(m) ? m : 'both';
}
async function getDeploymentMode() {
  // A single-tenant farm shares its printers' network, so it starts in local mode
  // (no connector downloads); the owner can still change it.
  return normalizeDeploymentMode(await getAppSetting('deployment_mode', singleTenant() ? 'local' : 'both'));
}

// Never return the TURN token, only whether one is set and enough of the key id
// to recognise which credential is in use. The token is write-only over the API:
// there is no code path that reads it back out to a browser.
async function turnStatus() {
  const { keyId, token } = await turnCredentials();
  return {
    configured: Boolean(keyId && token),
    key_id_hint: keyId ? `…${keyId.slice(-4)}` : null
  };
}
app.get('/api/admin/settings', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return {
    deployment_mode: await getDeploymentMode(),
    cf_turn: await turnStatus(),
    // Server scope only. This destination receives the application's own
    // operational logs and deliberately never tenant or connector data.
    server_log_url: await getAppSetting('server_log_url', '') || ''
  };
});
app.put('/api/admin/settings', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const body = req.body || {};
  if ('deployment_mode' in body) {
    await setAppSetting('deployment_mode', normalizeDeploymentMode(body.deployment_mode));
  }
  // Cloudflare TURN credentials. Empty string clears; absent leaves unchanged,
  // so the UI can save other settings without having to re-enter the token.
  if ('cf_turn_key_id' in body) {
    await setSecretSetting('cf_turn_key_id', String(body.cf_turn_key_id || '').trim());
  }
  if ('cf_turn_api_token' in body) {
    await setSecretSetting('cf_turn_api_token', String(body.cf_turn_api_token || '').trim());
  }
  if ('server_log_url' in body) {
    const u = String(body.server_log_url || '').trim();
    await setAppSetting('server_log_url', u || null);
    setSink('server', u, { job: 'openprinthq-control-plane', scope: 'server' });
  }
  return { ok: true, deployment_mode: await getDeploymentMode(), cf_turn: await turnStatus() };
});
// Ask Cloudflare to mint a throwaway credential so the owner finds out the
// token is wrong here, rather than from a camera that silently fails to
// connect for one user on one network three weeks later.
app.post('/api/admin/settings/turn-test', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const { keyId, token } = await turnCredentials();
  if (!keyId || !token) return reply.code(400).send({ ok: false, error: 'No TURN key id / token saved yet.' });
  const r = await mintTurn(60);
  if (!r) return reply.code(400).send({ ok: false, error: 'TURN is not configured.' });
  if (r.error) return reply.code(502).send({ ok: false, error: `Cloudflare rejected the credentials: ${r.error}` });
  const urls = [].concat(r.iceServers?.urls || []);
  return { ok: true, relay_urls: urls.length, sample: urls.slice(0, 3) };
});
const FEATURES = [
  { key: 'genfilament', name: 'GenFilament', desc: 'AI filament profile generator for OrcaSlicer / Bambu Studio', paid: true }
];
app.get('/api/admin/features', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return { features: FEATURES };
});
app.put('/api/admin/instances/:id/features', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const key = String(req.body?.key || '');
  if (!FEATURES.some((f) => f.key === key)) return reply.code(400).send({ error: 'unknown feature' });
  const inst = await setInstanceFeature(Number(req.params.id), key, !!req.body?.enabled);
  if (!inst) return reply.code(404).send({ error: 'instance not found' });
  return { ok: true, instance: inst };
});
// Per-instance file-storage quota (MB). Empty/null body -> unlimited. Stored only.
app.put('/api/admin/instances/:id/quota', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const raw = req.body?.quotaMb;
  let quotaMb = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    quotaMb = Number(raw);
    if (!Number.isInteger(quotaMb) || quotaMb < 0) return reply.code(400).send({ error: 'quotaMb must be an integer >= 0 or null' });
  }
  const inst = await setInstanceQuota(Number(req.params.id), quotaMb);
  if (!inst) return reply.code(404).send({ error: 'instance not found' });
  return { ok: true, instance: inst };
});
// All instances with live per-instance usage (best-effort; a down engine -> zeros).
app.get('/api/admin/instances', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const rows = await listAllInstances();
  const withStats = await Promise.all(rows.map(async (i) => {
    const base = engineBase(i);
    let stats = { printersTotal: 0, printersOnline: 0, activeJobs: 0 };
    if (base) {
      try {
        const parr = asArray(await fetch(base + '/api/v1/printers/').then(r => r.ok ? r.json() : []).catch(() => []));
        const statuses = await Promise.all(parr.map(p =>
          fetch(base + `/api/v1/printers/${p.id}/status`).then(r => r.ok ? r.json() : null).catch(() => null)));
        stats = {
          printersTotal: parr.length,
          printersOnline: statuses.filter(s => s && s.connected).length,
          activeJobs: statuses.filter(s => s && /print|run/i.test(String(s.state || ''))).length
        };
      } catch { /* engine down -> zeros */ }
    }
    return { ...i, stats };
  }));
  return { instances: withStats };
});
// Owner provisions an instance for an existing/new user by email.
app.post('/api/admin/instances', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const email = (req.body?.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply.code(400).send({ error: 'valid email required' });
  const user = await upsertUser(email, req.body?.name || null);
  try {
    const inst = await provisionForUser(user);
    return { ok: true, subdomain: inst.subdomain, status: inst.status };
  } catch (e) {
    return reply.code(500).send({ error: 'provisioning failed: ' + e.message });
  }
});

// ---- public: signup with invite code ------------------------------------
// Exposed via the reverse proxy's /api/pub/ route (NO forward-auth). Redeems an invite, creates the
// login user in Authentik, then provisions their instance. Errors are generic
// (no account/invite enumeration).
// Tells the signup page whether an invite is required yet — so the very first
// (bootstrap) account never sees an invite field that would only confuse them.
app.get('/api/pub/signup-info', async () => {
  return { inviteRequired: (await countUsers()) > 0, enabled: authentikConfigured() };
});
// Deployment-wide UI config. `deployment_mode` = 'cloud' | 'local'. Cloud shows
// the Cloud Client downloads + local connectors and defaults printer-add to
// "via connector"; local hides them (the engine is on the printers' LAN, so it
// reaches them directly). Public so the UI can shape itself before login.
app.get('/api/pub/config', async () => {
  return { connector_ws: true, deployment_mode: await getDeploymentMode() };
});
// Public SITE branding = the owner's branding, so the logged-out landing page can
// show the host's configured logo / site name. Unauthenticated (the proxy's /api/pub/ route,
// no forward-auth). Returns ONLY the branding sub-object (logos / siteName /
// wordmark / tagline / trademark / contact) — never theme, a11y, or other users'
// data. Empty object if no owner exists yet.
app.get('/api/pub/branding', async () => {
  const ownerId = await getOwnerUserId();
  if (!ownerId) return { branding: {} };
  const config = await getAppearance(ownerId);
  return { branding: (config && config.branding) || {} };
});
app.post('/api/pub/signup', async (req, reply) => {
  const b = req.body || {};
  const code = (b.code || '').toString().trim();
  const email = (b.email || '').toString().trim().toLowerCase();
  const name = (b.name || '').toString().trim().slice(0, 100);
  const password = (b.password || '').toString();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 10) {
    return reply.code(400).send({ error: 'a valid email and a 10+ character password are required' });
  }
  if (!authentikConfigured()) return reply.code(503).send({ error: 'signup is unavailable right now' });

  // Bootstrap: the very first account needs no invite and becomes the owner.
  const bootstrap = (await countUsers()) === 0;
  let invite = null;
  if (!bootstrap) {
    if (!code) return reply.code(400).send({ error: 'an invite code is required' });
    invite = await getValidInvite(code);
    if (!invite) return reply.code(400).send({ error: 'invalid or expired invite code' });
    if (invite.email && invite.email !== email) return reply.code(400).send({ error: 'this invite is for a different email' });
  }
  // A LOCAL OpenPrintHQ account for this email is a genuine duplicate — bail.
  if (await getUserByEmail(email)) {
    return reply.code(409).send({ error: 'an OpenPrintHQ account already exists for this email — sign in instead' });
  }
  // If the email already exists in Authentik (e.g. from another Authentik-backed
  // service), DON'T error — link OpenPrintHQ to that existing identity by
  // ensuring group membership (their existing password/other-service access is
  // untouched; the password typed here is ignored for a linked account). Only a
  // brand-new email gets a fresh Authentik user created. Either way we then
  // consume the invite + provision, so a failure leaves the code redeemable. The
  // first user lands in the owner group to match their bootstrapped is_owner flag.
  try {
    if (await authentikUserExists(email)) {
      await linkAuthentikUser(email, { owner: bootstrap });
    } else {
      await createAuthentikUser(email, name, password, { owner: bootstrap });
    }
  } catch (e) {
    req.log.error({ err: e.message }, 'authentik user create/link failed');
    return reply.code(502).send({ error: 'could not set up the login account' });
  }
  const user = await upsertUser(email, name || null);
  if (invite) await consumeInvite(code, user.id).catch(() => {});
  try { await provisionForUser(user); } catch (e) { req.log.error({ err: e.message }, 'provision after signup failed'); }
  return { ok: true, email, owner: bootstrap };
});

// ---- power circuits -----------------------------------------------------
// Which breaker circuit each printer sits on, used by staggered batch printing.
app.get('/api/printer-circuits', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return filterEngineAnswer(await printerAccess(req, user), '/api/printer-circuits', await getCircuits(user.id));
});
app.put('/api/printer-circuits', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const map = req.body || {};
  if (typeof map !== 'object' || Array.isArray(map)) return reply.code(400).send({ error: 'expected an object' });
  for (const [pid, circuit] of Object.entries(map)) {
    const id = Number(pid);
    if (!Number.isInteger(id)) continue;
    await setCircuit(user.id, id, circuit == null ? '' : String(circuit));
  }
  return await getCircuits(user.id);
});

// ---- printer automation (bed ejection / continuous printing, #20) -------
app.get('/api/printer-automation', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return filterEngineAnswer(await printerAccess(req, user), '/api/printer-automation', await getAutomation(user.id));
});
app.put('/api/printer-automation', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const map = req.body || {};
  if (typeof map !== 'object' || Array.isArray(map)) return reply.code(400).send({ error: 'expected an object' });
  const routeResults = {};
  for (const [pid, cfg] of Object.entries(map)) {
    const id = Number(pid);
    if (!Number.isInteger(id) || !cfg || typeof cfg !== 'object') continue;
    const patch = {};
    if ('auto_eject' in cfg) patch.auto_eject = !!cfg.auto_eject;
    if ('eject_gcode' in cfg) patch.eject_gcode = cfg.eject_gcode;
    if ('connector_id' in cfg) patch.connector_id = cfg.connector_id;
    await setAutomation(user.id, id, patch);
    if ('connector_id' in cfg) {
      try { routeResults[id] = cfg.connector_id ? await activateRoute(user.id, id) : await deactivateRoute(user.id, id); }
      catch (e) { routeResults[id] = { ok: false, reason: e.message || 'activation failed' }; }
    }
  }
  const out = await getAutomation(user.id);
  if (Object.keys(routeResults).length) out._routes = routeResults;
  return out;
});

// ---- local connectors: outbound tunnel for LAN printers (#28/#29) --------
registerConnectorRoutes(app);
app.get('/api/connectors', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const list = await listConnectors(user.id);
  // duplicate_agents surfaces the eviction alarm: repeated session replacement
  // means two agents are sharing this token and evicting each other, which the
  // user otherwise only sees as printers mysteriously flapping offline.
  return list.map((c) => ({
    ...c,
    online: isConnectorOnline(c.id),
    recent_session_replacements: connectorEvictionCount(c.id),
    duplicate_agents: connectorHasDuplicateAgents(c.id),
    // Self-reported by the agent, so decoration only — never used for auth.
    client: connectorClientIdentity(c.id)
  }));
});
app.post('/api/connectors', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const name = (req.body?.name || 'connector').toString().slice(0, 60);
  // Provision the command-signing key pair alongside the connector. Without
  // this, a fresh account holds a connector it cannot send signed commands to,
  // and the first job would have to generate the key on the hot path.
  try { await ensureKeyPair(user.id); }
  catch (err) { app.log.error({ err, userId: user.id }, 'ensureKeyPair failed on connector create'); }
  return await createConnector(user.id, name);
});
app.delete('/api/connectors/:id', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const id = Number(req.params.id);
  if (Number.isInteger(id)) await deleteConnector(user.id, id);
  return { ok: true };
});

// Register (or clear) a connector's own public key for mutual auth (SSH-style).
app.patch('/api/connectors/:id', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return reply.code(400).send({ error: 'bad id' });
  const pem = (req.body?.client_public_key ?? '').toString();
  if (pem.trim()) {
    try { createPublicKey(pem.trim()); }
    catch { return reply.code(400).send({ error: 'not a valid PEM public key' }); }
  }
  await setConnectorClientKey(user.id, id, pem);
  return { ok: true, has_client_key: !!pem.trim() };
});

// LAN printer discovery through a specific connector (site). The scan runs on
// that connector's own network — where the printers actually are — not on the
// cloud engine, so it can see LAN-only printers the cloud never could.
app.post('/api/connectors/:id/discover', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return reply.code(400).send({ error: 'bad id' });
  if (!connectorOnline(user.id, id)) {
    dbg('connector', 'discover requested but connector offline', { userId: user.id, connectorId: id });
    return { connector_online: false, devices: [] };
  }
  const windowMs = Math.min(Math.max(Number(req.body?.window_ms) || 4000, 1000), 12000);
  // Optional caller-supplied subnet to scan (defaults on the agent to its host
  // LAN). Enforce a /24 max so a scan can't fan out across a huge range.
  let subnet = (req.body?.subnet || '').toString().trim();
  if (subnet) {
    const m = subnet.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/);
    if (!m || Number(m[2]) < 24 || Number(m[2]) > 32) {
      return reply.code(400).send({ error: 'subnet must be CIDR /24 or narrower (e.g. 192.0.2.0/24)' });
    }
  }
  dbg('connector', 'discover -> connector', { userId: user.id, connectorId: id, window_ms: windowMs, subnet: subnet || 'auto' });
  const job = { kind: 'discover', window_ms: windowMs };
  if (subnet) job.subnet = subnet;
  const r = await proxyViaConnector(user.id, job, windowMs + 8000, id);
  // Apply the learned friendly-name mapping to discovered devices (display only).
  const devices = await Promise.all((r.devices || []).map(async (d) => {
    if (d.vendor && d.model) {
      const hit = await getModelName(d.vendor, d.model);
      if (hit?.friendly_name) return { ...d, friendly_model: hit.friendly_name };
    }
    return d;
  }));
  dbg('connector', 'discover result', { userId: user.id, connectorId: id, found: devices.length, error: r.error || null });
  return { connector_online: true, devices, error: r.error || null };
});

// ---- printer model-name mapping (P4/P5) ---------------------------------
// Public-ish lookup: given vendor+code, return the learned friendly name (used
// by the add form to pre-fill Model). Requires an authenticated user.
app.get('/api/model-names/lookup', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const hit = await getModelName(req.query?.vendor, req.query?.code);
  return { friendly_name: hit?.friendly_name || null, locked: !!hit?.locked };
});
// Learn a mapping when a user names a model on add (fill-when-empty; never
// overwrites an existing or locked entry). Any authenticated user can teach.
app.post('/api/model-names/learn', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const { vendor, code, friendly_name } = req.body || {};
  if (!vendor || !code || !friendly_name) return { ok: false };
  const row = await learnModelName(vendor, code, friendly_name);
  return { ok: true, mapping: row || null };
});
// Admin CRUD for the Printer Names tab (owner-only).
app.get('/api/admin/model-names', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  return { model_names: await listModelNames() };
});
app.put('/api/admin/model-names', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const { vendor, code, friendly_name, locked } = req.body || {};
  if (!vendor || !code || !friendly_name) return reply.code(400).send({ error: 'vendor, code, friendly_name required' });
  const row = await upsertModelNameForce(vendor, code, friendly_name, !!locked);
  return { ok: true, mapping: row };
});
app.patch('/api/admin/model-names/lock', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const { vendor, code, locked } = req.body || {};
  const row = await setModelNameLock(vendor, code, !!locked);
  if (!row) return reply.code(404).send({ error: 'mapping not found' });
  return { ok: true, mapping: row };
});
app.delete('/api/admin/model-names', async (req, reply) => {
  const owner = await requireOwner(req, reply); if (!owner) return;
  const { vendor, code } = req.body || {};
  if (!vendor || !code) return reply.code(400).send({ error: 'vendor, code required' });
  await deleteModelName(vendor, code);
  return { ok: true };
});

app.post('/api/connectors/test', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const b = req.body || {};
  const host = (b.host || '').toString();
  const port = Number(b.port) || 80;
  if (!host) return reply.code(400).send({ error: 'host required' });
  const r = await proxyViaConnector(user.id, {
    host, port, scheme: (b.scheme || 'http').toString(),
    path: (b.path || '/').toString(), method: 'GET'
  });
  const bytes = r.body ? Buffer.from(r.body, 'base64').length : 0;
  return { status: r.status ?? null, error: r.error || null, bytes };
});

app.post('/api/connectors/tcp-test', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const b = req.body || {};
  const host = (b.host || '').toString();
  const port = Number(b.port) || 0;
  if (!host || !port) return reply.code(400).send({ error: 'host and port required' });
  const payload = b.payload_b64 ? Buffer.from(b.payload_b64, 'base64') : null;
  const chunks = [];
  const out = await new Promise((resolve) => {
    let opened = false;
    const t = openTcpStream(user.id, host, port);
    const finish = (extra) => resolve({ opened, ...extra });
    const timer = setTimeout(() => { try { t.close(); } catch {} finish({ note: 'read window elapsed' }); }, Number(b.window_ms) || 3000);
    t.on('open', () => { opened = true; if (payload) t.write(payload); });
    t.on('data', (d) => chunks.push(d));
    t.on('close', (err) => { clearTimeout(timer); finish({ error: err || null }); });
  });
  const buf = Buffer.concat(chunks);
  return { ...out, bytes: buf.length, preview: buf.subarray(0, 160).toString('utf8').replace(/[^\x20-\x7e]/g, '.') };
});

// ---- connector command-signing key (RSA-2048) ---------------------------
app.get('/api/connector/signing-key', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const k = await getSigningPublic(user.id);
  if (!k?.public_pem) return { public_pem: null, fingerprint: null, created_at: null };
  // The fingerprint is what an operator compares against the value their agent
  // prints when it pins the key. Without it, trust-on-first-use has no
  // out-of-band confirmation step and the pin is only as good as the network
  // during pairing.
  return { public_pem: k.public_pem, fingerprint: fingerprint(k.public_pem), created_at: k.created_at || null };
});
app.post('/api/connector/signing-key', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const { publicPem, privatePem } = generateKeyPair();
  await setSigningKey(user.id, publicPem, encryptPrivate(privatePem));
  invalidateSigningCache(user.id);
  // Rotation invalidates the pin held by every paired connector. Those
  // connectors reject all commands until they are re-paired.
  app.log.warn({ userId: user.id, fingerprint: fingerprint(publicPem) }, 'connector signing key rotated');
  return { public_pem: publicPem, fingerprint: fingerprint(publicPem) };
});
app.delete('/api/connector/signing-key', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  await deleteSigningKey(user.id);
  invalidateSigningCache(user.id);
  return { ok: true };
});

// ---- temperature-staggered batch printing -------------------------------
app.post('/api/batch', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const b = req.body || {};
  const fileId = Number(b.file_id);
  const printers = Array.isArray(b.printers) ? b.printers
    .map((p) => ({ id: Number(p.id), name: p.name })).filter((p) => Number.isInteger(p.id)) : [];
  if (!Number.isInteger(fileId)) return reply.code(400).send({ error: 'file_id required' });
  if (printers.length === 0) return reply.code(400).send({ error: 'select at least one printer' });
  { const access = await printerAccess(req, user);
    if (printers.some((p) => !allows(access, p.id))) return reply.code(404).send({ error: 'printer not found' }); }
  try {
    const batch = await startBatch(user, {
      fileId, fileName: b.file_name || null, printers,
      staggered: b.staggered !== false,
      maxPreheat: Number(b.max_preheat) || 1,
      tolerance: b.tolerance != null ? Number(b.tolerance) : 3.0,
      maxWaitSecs: b.max_wait_secs != null ? Number(b.max_wait_secs) : 900
    });
    return batch;
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message || 'could not start batch' });
  }
});

app.get('/api/batch/active', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const batch = await activeBatchForUser(user);
  return batch && (await allTheirs(req, user, batch)) ? batch : { status: 'none' };
});

// A batch is followed, moved on and canceled by someone who has every printer it is on.
async function allTheirs(req, user, batch) {
  const access = await printerAccess(req, user);
  return (batch.steps || []).every((s) => allows(access, s.printerId));
}
async function ownBatch(req, reply) {
  const user = await requireUser(req, reply); if (!user) return null;
  const batch = await getBatchById(Number(req.params.id));
  if (!batch || batch.user_id !== user.id || !(await allTheirs(req, user, batch))) { reply.code(404).send({ error: 'batch not found' }); return null; }
  return batch;
}
app.post('/api/batch/:id/advance', async (req, reply) => {
  const batch = await ownBatch(req, reply); if (!batch) return;
  return await advanceBatch(batch);
});
app.post('/api/batch/:id/cancel', async (req, reply) => {
  const batch = await ownBatch(req, reply); if (!batch) return;
  return await cancelBatch(batch);
});

// ---- integrations: token + public read-only endpoints -------------------
// A per-user bearer token lets external systems (Home Assistant, Homepage,
// Prometheus) read fleet status without Authentik SSO. These /api/pub/* routes
// are exposed publicly by the reverse proxy (no forward-auth) and authenticate by token.

async function buildSummary(inst) {
  const base = engineBase(inst);
  const out = { instance: inst?.subdomain || null, status: inst?.status || 'unknown',
    printers_total: 0, printers_online: 0, active_jobs: 0, queued: 0, success_rate: null, printers: [] };
  if (!base) return out;
  const [printers, queue, pstats] = await Promise.all([
    fetch(base + '/api/v1/printers/').then(r => r.ok ? r.json() : []).catch(() => []),
    fetch(base + '/api/v1/queue/').then(r => r.ok ? r.json() : []).catch(() => []),
    fetch(base + '/api/v1/archives/stats').then(r => r.ok ? r.json() : null).catch(() => null)
  ]);
  const parr = asArray(printers), qarr = asArray(queue);
  const statuses = await Promise.all(parr.map(p =>
    fetch(base + `/api/v1/printers/${p.id}/status`).then(r => r.ok ? r.json() : null).catch(() => null)));
  out.printers = parr.map((p, i) => {
    const s = statuses[i] || {};
    const t = s.temperatures || {};
    return {
      id: p.id, name: p.name || p.model || ('Printer ' + p.id),
      connected: !!s.connected, state: (s.state || (s.connected ? 'idle' : 'offline')).toString().toLowerCase(),
      progress: s.progress ?? null,
      nozzle: t.nozzle ?? null, bed: t.bed ?? null,
      job: s.subtask_name || s.gcode_file || null
    };
  });
  out.printers_total = parr.length;
  out.printers_online = out.printers.filter(p => p.connected).length;
  out.active_jobs = out.printers.filter(p => /print|run/.test(p.state)).length;
  out.queued = qarr.length;
  const total = pstats?.total_prints ?? 0;
  out.success_rate = total > 0 ? Math.round((pstats.successful_prints / total) * 100) : null;
  return out;
}

// Resolve the token → user → instance for public requests.
async function pubInstance(req, reply) {
  const token = (req.query?.token || (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '') || '').toString();
  const user = await getUserByIntegrationToken(token);
  if (!user) { reply.code(401).send({ error: 'invalid or missing token' }); return null; }
  return await getInstanceForUser(user.id);
}

app.get('/api/pub/summary', async (req, reply) => {
  const inst = await pubInstance(req, reply); if (inst === null) return;
  reply.header('access-control-allow-origin', '*');
  return await buildSummary(inst);
});

app.get('/api/pub/metrics', async (req, reply) => {
  const inst = await pubInstance(req, reply); if (inst === null) return;
  const s = await buildSummary(inst);
  const esc = (v) => String(v).replace(/[\\"\n]/g, '_');
  const lines = [
    '# HELP ophq_printers_total Printers configured', '# TYPE ophq_printers_total gauge',
    `ophq_printers_total ${s.printers_total}`,
    '# HELP ophq_printers_online Printers currently connected', '# TYPE ophq_printers_online gauge',
    `ophq_printers_online ${s.printers_online}`,
    '# HELP ophq_active_jobs Printers currently printing', '# TYPE ophq_active_jobs gauge',
    `ophq_active_jobs ${s.active_jobs}`,
    '# HELP ophq_queued Jobs waiting in the queue', '# TYPE ophq_queued gauge',
    `ophq_queued ${s.queued}`
  ];
  if (s.success_rate != null) {
    lines.push('# HELP ophq_success_rate Print success rate percent', '# TYPE ophq_success_rate gauge', `ophq_success_rate ${s.success_rate}`);
  }
  lines.push('# HELP ophq_printer_online Per-printer connected (1/0)', '# TYPE ophq_printer_online gauge');
  for (const p of s.printers) lines.push(`ophq_printer_online{printer="${esc(p.name)}",id="${p.id}"} ${p.connected ? 1 : 0}`);
  lines.push('# HELP ophq_printer_progress Per-printer job progress percent', '# TYPE ophq_printer_progress gauge');
  for (const p of s.printers) if (p.progress != null) lines.push(`ophq_printer_progress{printer="${esc(p.name)}",id="${p.id}"} ${Math.round(p.progress)}`);
  lines.push('# HELP ophq_printer_nozzle_temp Per-printer nozzle temperature C', '# TYPE ophq_printer_nozzle_temp gauge');
  for (const p of s.printers) if (p.nozzle != null) lines.push(`ophq_printer_nozzle_temp{printer="${esc(p.name)}",id="${p.id}"} ${p.nozzle}`);
  lines.push('# HELP ophq_printer_bed_temp Per-printer bed temperature C', '# TYPE ophq_printer_bed_temp gauge');
  for (const p of s.printers) if (p.bed != null) lines.push(`ophq_printer_bed_temp{printer="${esc(p.name)}",id="${p.id}"} ${p.bed}`);
  reply.header('content-type', 'text/plain; version=0.0.4');
  return lines.join('\n') + '\n';
});

// Token management (authenticated). Returns the token + ready-to-use URLs.
app.get('/api/integration-token', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  let token = await getIntegrationToken(user.id);
  if (!token) token = await setIntegrationToken(user.id, 'ophq_' + randomBytes(24).toString('hex'));
  return { token };
});
app.post('/api/integration-token/regenerate', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const token = await setIntegrationToken(user.id, 'ophq_' + randomBytes(24).toString('hex'));
  return { token };
});

// ---- durable access keys (browser extension, scripts) --------------------
// The same print-host token a slicer session gets, but minted by the user and
// with no session to expire with. It is the credential the browser extension
// holds, and it is deliberately the SAME kind of credential rather than a new
// one: it reaches the same three things (presign, rescan, print-host upload),
// so a second token type would only mean two things to revoke.
//
// Kept apart from slicer tokens by `kind`, because the slicer bootstrap purges
// a user's tokens on every session start.
//
// The secret is stored as written, matching the existing print-host and
// integration tokens. Hashing at rest is the right end state and is a change to
// make for all three at once, not one that should land here and leave the table
// half one scheme and half the other.
const MAX_EXT_KEYS = 10;

app.get('/api/access-keys', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  // API keys have their own list (/api/api-keys) with scopes; this one is the extension, slicer and library keys.
  const rows = (await listPrintHostTokens(actorOf(user).id)).filter((r) => r.kind !== 'api');
  return rows.map((r) => ({
    id: r.token_id,
    label: r.label,
    kind: r.kind,
    prefix: r.token_prefix,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    expiresAt: r.expires_at
  }));
});

app.post('/api/access-keys', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const label = String(req.body?.label || '').trim().slice(0, 80) || 'Browser extension';
  // A cap, because there is no reason for an account to hold dozens and an
  // unbounded list is how a leaked session quietly mints a permanent foothold.
  if (await countPrintHostTokens(actorOf(user).id, 'extension') >= MAX_EXT_KEYS) {
    return reply.code(409).send({ error: 'key limit reached, revoke one first' });
  }
  // Optional expiry in days. No default: a key the user has to re-issue on a
  // schedule they did not ask for is a key they will paste into a text file.
  const days = Number(req.body?.expiresInDays || 0);
  const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000) : null;
  const secret = 'ophqx_' + randomBytes(24).toString('base64url');
  const { token, tokenId } = await createPrintHostToken(actorOf(user).id, secret, label, expiresAt, 'extension');
  req.log.info({ userId: user.id, label }, 'access key minted');
  // The only time the secret is ever returned.
  return reply.code(201).send({
    token,
    id: tokenId,
    label,
    expiresAt: expiresAt ? expiresAt.toISOString() : null
  });
});

app.delete('/api/access-keys/:id', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const ok = await revokePrintHostToken(actorOf(user).id, String(req.params.id));
  if (!ok) return reply.code(404).send({ error: 'no such key' });
  req.log.info({ userId: user.id }, 'access key revoked');
  return { revoked: true };
});

// ---- scoped API keys (apikeys.js): programs, not browsers ------------------
// Managed only from a signed-in session: a key can never list, mint or revoke keys.
const MAX_API_KEYS = 20;

app.get('/api/api-keys', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const rows = (await listPrintHostTokens(actorOf(user).id)).filter((r) => r.kind === 'api');
  return rows.map((r) => ({
    id: r.token_id, label: r.label, scope: r.scope, prefix: r.token_prefix,
    createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at
  }));
});

app.post('/api/api-keys', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const scope = normalizeScope(req.body?.scope);
  if (!scope) return reply.code(400).send({ error: `scope is one of ${SCOPES.join(', ')}` });
  if (!mayMakeKey(await rightsOf(req, user), scope)) return reply.code(403).send({ error: `your role on this farm cannot make a key with the scope ${scope}` });
  const label = String(req.body?.label || '').trim().slice(0, 80) || 'API key';
  if (await countPrintHostTokens(actorOf(user).id, 'api') >= MAX_API_KEYS) {
    return reply.code(409).send({ error: 'key limit reached, revoke one first' });
  }
  const days = Number(req.body?.expiresInDays || 0);
  if (days && !(days >= 1 && days <= 3650)) return reply.code(400).send({ error: 'expiresInDays is 1 to 3650, or 0 for none' });
  const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000) : null;
  const secret = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  const { token, tokenId } = await createPrintHostToken(actorOf(user).id, secret, label, expiresAt, 'api', scope);
  req.log.info({ userId: user.id, label, scope }, 'api key minted');
  return reply.code(201).send({ token, id: tokenId, label, scope, expiresAt: expiresAt ? expiresAt.toISOString() : null });
});

app.delete('/api/api-keys/:id', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const ok = await revokePrintHostToken(actorOf(user).id, String(req.params.id));
  if (!ok) return reply.code(404).send({ error: 'no such key' });
  req.log.info({ userId: user.id }, 'api key revoked');
  return { revoked: true };
});

/**
 * The caller of a route that keys may use: the holder of an API key whose scope covers `need`, or else the
 * signed-in person. A request that carries a key is judged by the key alone, never by identity headers next to
 * it: key requests bypass forward-auth at the proxy, so those headers prove nothing there.
 * Answers the user row, or sends the error and answers null.
 */
async function callerFor(req, reply, need) {
  if (!presentedKey(req)) return requireUser(req, reply);
  const got = await keyCaller(req, reply, need, { resolveToken: resolvePrintHostToken, getUser: getUserById });
  if (!got) return null;
  req.apiKey = got.key;
  return heldToRights(req, reply, await teamView(got.user));
}

// ---- appearance (Look & Feel) ------------------------------------------
// Per-user theme + branding. Stored as one JSON blob; never shared between
// users, so one account's theme can't affect another's.
const MAX_IMG = 512 * 1024;            // per image (each logo / favicon) data-URI cap
const MAX_APPEARANCE = 4 * 1024 * 1024; // whole-config cap (3 logos + favicon + colours)
function validImageDataUri(s) {
  return typeof s === 'string' && (s === '' || (/^data:image\/(png|jpeg|jpg|svg\+xml|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/.test(s) && s.length <= MAX_IMG));
}
app.get('/api/appearance', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const config = await getAppearance(user.id);
  return { config: config || null };
});
app.put('/api/appearance', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const config = req.body;
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return reply.code(400).send({ error: 'config object required' });
  }
  const b = config.branding || {};
  if (!validImageDataUri(b.logo || '')) return reply.code(400).send({ error: 'logo must be an image data-URI under 512 KB' });
  if (!validImageDataUri(b.favicon || '')) return reply.code(400).send({ error: 'favicon must be an image data-URI under 512 KB' });
  const logos = (b.logos && typeof b.logos === 'object') ? b.logos : {};
  for (const slot of ['light', 'dark', 'accessible']) {
    if (!validImageDataUri(logos[slot] || '')) return reply.code(400).send({ error: `${slot} logo must be an image data-URI under 512 KB` });
  }
  // Light sanitation of per-user nav customization (best-effort coercion, not
  // rejection): order/hidden become string arrays; links become {label,url} with
  // http(s) urls only. Other config keys pass through unchanged.
  if (config.nav !== undefined) {
    const n = (config.nav && typeof config.nav === 'object' && !Array.isArray(config.nav)) ? config.nav : {};
    const strArr = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
    const links = Array.isArray(n.links) ? n.links : [];
    config.nav = {
      order: strArr(n.order),
      hidden: strArr(n.hidden),
      links: links
        .filter((l) => l && typeof l === 'object' && typeof l.url === 'string' && /^https?:\/\//i.test(l.url.trim()))
        .map((l) => ({ label: typeof l.label === 'string' ? l.label : '', url: l.url.trim() }))
    };
  }
  if (JSON.stringify(config).length > MAX_APPEARANCE) return reply.code(413).send({ error: 'appearance config too large' });
  await setAppearance(user.id, config);
  return { ok: true };
});

// ---- cameras: live video ---------------------------------------------------
// Fresh ICE servers (STUN + short-lived Cloudflare TURN) for the browser.
app.get('/api/camera/ice', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  return { iceServers: await iceServers() };
});
// ---- agent-local camera relay (Option A; OctoEverywhere-style) ----------
// For connector-routed printers the cloud engine can't reach the printer's LAN
// camera. Instead the on-LAN agent runs go2rtc locally (Bambu RTSPS) or fetches
// the webcam URL locally (Klipper), and relays a JPEG frame up through the
// connector tunnel. The engine's external_camera_url is pointed at the INTERNAL
// endpoint below (gateway-secret gated, keyed by userId+printerId) so the
// engine's existing external-camera path just works. Architecture credit:
// OctoEverywhere (https://github.com/QuinnDamerell/OctoPrint-OctoEverywhere, AGPL-3.0).
async function relayCameraFrame(userId, pid, reply) {
  const autoAll = await getAutomation(userId);
  const connectorId = autoAll[pid]?.connector_id ?? null;
  if (!connectorId) return reply.code(409).send({ error: 'printer is not connector-routed' });
  const inst = await getInstanceForUser(userId);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance' });
  let printer;
  try { printer = await (await fetch(`${base}/api/v1/printers/${pid}`)).json(); }
  catch { return reply.code(404).send({ error: 'printer not found' }); }
  const vendor = printer.connection_type;
  const directHost = autoAll[pid]?.direct_host || printer.ip_address;
  const job = vendor === 'bambu'
    // Carry the address and access code so the connector can re-register the
    // stream if its go2rtc restarted since registration. Without them a lost
    // go2rtc meant frames failed forever, because the control-plane only
    // registers a camera that is not already enabled.
    ? { kind: 'camera-frame', vendor, name: `p${pid}`, printer_id: pid, ip: directHost, access_code: printer.access_code }
    : { kind: 'camera-frame', vendor, snapshot_url: `http://${directHost}/webcam/?action=snapshot`, printer_id: pid };
  const r = await proxyViaConnector(userId, job, 12000, connectorId);
  if (!r || r.status !== 200 || !r.body) return reply.code(r?.status || 502).send({ error: withoutSecrets(r?.error) || 'frame relay failed' });
  reply.header('content-type', (r.headers && r.headers['content-type']) || 'image/jpeg');
  reply.header('cache-control', 'no-cache, no-store, must-revalidate');
  return reply.send(Buffer.from(r.body, 'base64'));
}
// Internal (engine-facing): the printer's external_camera_url points here.
app.get('/api/internal/camera-relay/:userId/:printerId/frame', async (req, reply) => {
  const userId = Number(String(req.params.userId).replace(/[^0-9]/g, ''));
  const pid = Number(String(req.params.printerId).replace(/[^0-9]/g, ''));
  // The engine fetches this address itself and has no way to attach a header, so
  // it carries a pass for this one printer's frames (gateway.js).
  if (!framePassFits(req, userId, pid)) return reply.code(403).send({ error: 'forbidden' });
  if (!userId || !pid) return reply.code(400).send({ error: 'bad id' });
  return relayCameraFrame(userId, pid, reply);
});
// Browser-facing (authed): direct frame fetch for the logged-in user.
app.get('/api/camera-relay/:printerId/frame', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (await denyPrinter(req, reply, user, String(req.params.printerId).replace(/[^0-9]/g, ''))) return;
  const pid = Number(String(req.params.printerId).replace(/[^0-9]/g, ''));
  if (!pid) return reply.code(400).send({ error: 'bad printer id' });
  return relayCameraFrame(user.id, pid, reply);
});

// The websocket of a camera's live view, for go2rtc's own player (cameraSocket.js). Over it the player asks for the
// video both ways at once: WebRTC, straight from go2rtc, and fragmented MP4 through the farm (MSE), which needs
// nothing but the page's own HTTPS connection. The same sign-in and per-person printer access as the rest of the
// farm, checked before the upgrade; the stream is one of the printer's own cameras, never a source from the browser.
// The camera a printer's viewer shows: the one ?stream= names, or else the printer's first camera that is
// switched on (its own, then the engine's, then any added by URL). So switching a printer's own camera off,
// say a 1080p MJPEG webcam, and adding its H.264 restream makes the restream what everyone sees.
async function cameraStreamFor(req, user, pid) {
  const inst = await getInstanceForUser(user.id);
  if (!inst) return null;
  const wanted = String(req.query?.stream || '');
  let cam = null;
  let listed = false;
  try {
    const mine = (await cameraList({ base: engineBase(inst), inst, userId: user.id }, { withSource: true }))
      .filter((c) => c.printer_id === Number(pid) && c.enabled);
    cam = wanted ? mine.find((c) => c.stream_name === wanted) : mine[0];
    listed = true;
  } catch { /* engine down */ }
  // The list is the one place that says which cameras a printer has: with none in it, there is nothing to try.
  if (!cam) return wanted || listed ? null : ensureStream(inst, user.id, pid);
  // A camera go2rtc cannot pull, or got nothing from when last checked (a Bambu printer with LAN liveview off), is
  // shown as pictures: answering at once spares the viewer a wait for video that will not come.
  if (!cam._source || !cam.live) return null;
  if (!await registerCamera(cam)) return null;
  await keepOpen(cam);
  return cam.stream_name;
}

app.get('/api/camera/mse/:printerId', {
  websocket: true,
  preValidation: async (req, reply) => {
    const user = await requireUser(req, reply); if (!user) return;
    const pid = String(req.params.printerId).replace(/[^0-9]/g, '');
    if (!pid) return reply.code(400).send({ error: 'bad printer id' });
    if (await denyPrinter(req, reply, user, pid)) return;
    const connectorId = (await getAutomation(user.id))[pid]?.connector_id ?? null;
    if (connectorId) { req.viaConnector = { user, pid, connectorId }; return; }
    const name = await cameraStreamFor(req, user, pid);
    if (!name) return reply.code(404).send({ error: 'no camera stream for this printer' });
    req.cameraStream = name;
  }
}, (socket, req) => {
  if (req.viaConnector) {
    const { user, pid, connectorId } = req.viaConnector;
    return connectorSession(socket, async (sdp) => {
      const r = await connectorAnswer(user, await getInstanceForUser(user.id), pid, connectorId, JSON.stringify({ type: 'offer', sdp }));
      if (!r.answer) throw new Error(r.error);
      return (typeof r.answer === 'string' ? JSON.parse(r.answer) : r.answer).sdp;
    });
  }
  const upstream = new WebSocket(`${GO2RTC_URL.replace(/^http/, 'ws')}/api/ws?src=${encodeURIComponent(req.cameraStream)}`);
  upstream.binaryType = 'arraybuffer';
  const pending = [];
  const close = () => { try { upstream.close(); } catch { /* */ } try { socket.close(); } catch { /* */ } };
  upstream.onopen = () => { for (const m of pending.splice(0)) upstream.send(m); };
  upstream.onmessage = (e) => {
    if (socket.readyState !== 1) return;
    // A slow browser must not make this server hold a growing backlog of video: past a few seconds of it,
    // drop the connection and let the page connect again at the live edge.
    if (socket.bufferedAmount > 8 * 1024 * 1024) return close();
    // go2rtc's messages can name the camera's address, which holds its sign-in (a Bambu access code).
    socket.send(typeof e.data === 'string' ? withoutSecrets(e.data) : Buffer.from(e.data));
  };
  upstream.onerror = close;
  upstream.onclose = close;
  socket.on('message', (data, isBinary) => {
    const m = playerMessage(data, isBinary);
    if (!m) return;
    const text = JSON.stringify(m);
    if (upstream.readyState === 1) upstream.send(text); else pending.push(text);
  });
  socket.on('close', close);
  socket.on('error', close);
  dbg('camera', 'live view', { stream: req.cameraStream });
});

// Connector-routed printers: the camera is on a LAN this server cannot reach, so its go2rtc could never pull it. The
// offer goes to the connector's OWN go2rtc instead. Only the SDP crosses this server; the media then flows
// browser <-> connector directly, which keeps camera bandwidth off the cloud host and needs no inbound port.
// Answers {answer} or {code, error}.
async function connectorAnswer(user, inst, printerId, connectorId, offer) {
  const pid = Number(printerId);
  const base = engineBase(inst);
  if (!base) return { code: 409, error: 'no running instance' };
  let printer;
  try { printer = await (await fetch(`${base}/api/v1/printers/${pid}`)).json(); }
  catch { return { code: 404, error: 'printer not found' }; }
  const vendor = printer.connection_type;
  const directHost = (await getAutomation(user.id))[pid]?.direct_host || printer.ip_address;
  const job = { kind: 'camera-webrtc', vendor, name: `p${pid}`, printer_id: pid, offer };
  if (vendor === 'bambu') {
    job.ip = directHost;
    job.access_code = printer.access_code;
    // The marketing name, and whether this model has RTSP, are resolved here: the connector must never have to know
    // that "O1D" means "H2D", so a new printer model is a database row rather than a client release.
    job.model = await friendlyModelName('bambu', printer.model);
    job.rtsp = supportsRtsp(printer.model);
  } else {
    // Klipper has no RTSPS source, but Moonraker serves MJPEG, which go2rtc re-publishes as WebRTC. The address is the
    // PRINTER's, never external_camera_url: setupCameraRelay has pointed that at this server's own frame relay.
    job.snapshot_url = `http://${directHost}/webcam/?action=snapshot`;
  }
  // Long TTL: go2rtc reads ICE servers at startup, and every rotation costs it a restart. A day is well inside
  // Cloudflare's allowed range and keeps restarts rare.
  job.ice_servers = await iceServers(86400);
  const r = await proxyViaConnector(user.id, job, 20000, connectorId);
  if (!r || !r.ok || !r.answer) return { code: 502, error: withoutSecrets(r?.error) || 'connector did not answer the WebRTC offer' };
  return { answer: r.answer };
}

// One WebRTC offer for one answer, for programs. The web app's player uses the websocket above.
app.post('/api/camera/webrtc/:printerId', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (await denyPrinter(req, reply, user, String(req.params.printerId).replace(/[^0-9]/g, ''))) return;
  const pid = String(req.params.printerId).replace(/[^0-9]/g, '');
  if (!pid) return reply.code(400).send({ error: 'bad printer id' });
  const inst = await getInstanceForUser(user.id);
  if (!inst) return reply.code(409).send({ error: 'no running instance' });
  const offer = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);

  const connectorId = (await getAutomation(user.id))[pid]?.connector_id ?? null;
  if (connectorId) {
    const r = await connectorAnswer(user, inst, pid, connectorId, offer);
    if (!r.answer) return reply.code(r.code).send({ error: r.error });
    // go2rtc's answer is a complete {type, sdp}: wrapped once more, a browser silently rejects it.
    reply.header('content-type', 'application/json');
    return reply.send(r.answer);
  }

  // Local (same-network) printers: the cloud go2rtc can reach them directly.
  // ?stream= picks one of the printer's named cameras (GET /api/cameras); without
  // it, the printer's first camera that is switched on (cameraStreamFor).
  const name = await cameraStreamFor(req, user, pid);
  if (!name) return reply.code(404).send({ error: 'no WebRTC camera stream for this printer' });
  try {
    const res = await fetch(`${GO2RTC_URL}/api/webrtc?src=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': req.headers['content-type'] || 'application/json' },
      body: offer
    });
    reply.code(res.status);
    const ct = res.headers.get('content-type'); if (ct) reply.header('content-type', ct);
    if (!res.ok) return reply.send(withoutSecrets(await res.text()));   // an error can name the camera's address
    return reply.send(Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    return reply.code(502).send({ error: 'signaling relay failed: ' + e.message });
  }
});


// ---- named printer cameras (cameras.js) -------------------------------------
// Every printer's cameras as named go2rtc streams: its own camera, the engine's
// external camera, and any added here (a chamber camera, say). A read key can
// list them and pull single frames, so a program can show a printer's camera
// without reaching the printer or go2rtc. Adding, changing and removing cameras
// needs control.
async function cameraCtx(user) {
  const inst = await getInstanceForUser(user.id);
  return { base: engineBase(inst), inst, userId: user.id };
}
// The registration loop runs as nobody in particular: in single-tenant mode
// there is one engine and the camera list is the same for every account.
async function singleTenantEngine() {
  return singleTenant() ? { base: engineUrl(), inst: { subdomain: 'single' }, userId: 0 } : null;
}
const resyncSoon = (log) => {
  if (singleTenant()) resyncCameras({ engine: singleTenantEngine, log }).catch(() => {});
};

app.get('/api/cameras', async (req, reply) => {
  const user = await callerFor(req, reply, 'read'); if (!user) return;
  const ctx = await cameraCtx(user);
  if (!ctx.base) return reply.code(409).send({ error: 'no running instance for this account' });
  try {
    const access = await printerAccess(req.apiKey ? null : req, user);
    return { streams: forApi(await cameraList(ctx)).filter((c) => c.printer_id == null || allows(access, c.printer_id)) };
  } catch (e) {
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
});

// One JPEG from one of the caller's own camera streams. Only streams in the
// caller's list are served, so this can never be used to make go2rtc pull an
// arbitrary source.
// The caller's own camera called `src`, registered with go2rtc, or null after
// answering the request. Only streams in the caller's list are served, so no
// endpoint can make go2rtc pull an arbitrary source.
async function ownCamera(req, reply, user) {
  const src = String(req.query?.src || '');
  if (!/^[a-z0-9_]{1,80}$/i.test(src)) { reply.code(400).send({ error: 'src is a stream name from /api/cameras' }); return null; }
  const ctx = await cameraCtx(user);
  if (!ctx.base) { reply.code(409).send({ error: 'no running instance for this account' }); return null; }
  let mine;
  try { mine = (await cameraList(ctx, { withSource: true })).find((c) => c.stream_name === src); }
  catch (e) { reply.code(502).send({ error: 'engine unreachable: ' + e.message }); return null; }
  if (!mine || (mine.printer_id != null && !allows(await printerAccess(req.apiKey ? null : req, user), mine.printer_id))) { reply.code(404).send({ error: 'no such camera' }); return null; }
  if (!mine.enabled) { reply.code(409).send({ error: 'this camera is switched off' }); return null; }
  // Registers it only when go2rtc doesn't hold it as it is now: a go2rtc that lost it, or an address just changed.
  await registerCamera(mine);
  return { ...mine, _base: ctx.base };
}

// One JPEG from one of the caller's own camera streams.
app.get('/api/cameras/frame.jpeg', async (req, reply) => {
  const user = await callerFor(req, reply, 'read'); if (!user) return;
  const mine = await ownCamera(req, reply, user); if (!mine) return;
  const jpeg = await cameraFrame(mine, mine._base);
  if (!jpeg) return reply.code(502).send({ error: 'the camera did not return a frame' });
  reply.header('content-type', 'image/jpeg');
  reply.header('cache-control', 'no-cache, no-store, must-revalidate');
  return reply.send(jpeg);
});

// Live video of one of the caller's own cameras as HLS in fragmented MP4, which
// iOS and Android play natively at the camera's own quality: go2rtc holds one
// connection to the camera while anyone watches and passes the H.264 through.
// The playlist's links are relative (hls/playlist.m3u8?id=...), so a player
// that opened /api/cameras/stream.m3u8 fetches them from /api/cameras/hls/.
app.get('/api/cameras/stream.m3u8', async (req, reply) => {
  const user = await callerFor(req, reply, 'read'); if (!user) return;
  const mine = await ownCamera(req, reply, user); if (!mine) return;
  if (!mine._source) return reply.code(409).send({ error: 'this camera is shown as still pictures, not video' });
  await keepOpen(mine);
  let r;
  try { r = await fetch(`${GO2RTC_URL}/api/stream.m3u8?src=${encodeURIComponent(mine.stream_name)}&mp4`, { signal: AbortSignal.timeout(20000) }); }
  catch (e) { return reply.code(502).send({ error: 'the camera did not start: ' + e.message }); }
  if (!r.ok) return reply.code(502).send({ error: `the camera did not start (go2rtc HTTP ${r.status})` });
  reply.header('content-type', 'application/vnd.apple.mpegurl');
  reply.header('cache-control', 'no-cache, no-store, must-revalidate');
  return reply.send(Buffer.from(await r.arrayBuffer()));
});

// The parts of a live view: its playlist, init segment and media segments.
// go2rtc names each viewer's session with an unguessable id; only these files
// and only id/n query parameters are passed on.
const HLS_FILES = /^(playlist\.m3u8|init\.mp4|segment\.(m4s|ts))$/;
app.get('/api/cameras/hls/:file', async (req, reply) => {
  const user = await callerFor(req, reply, 'read'); if (!user) return;
  const file = String(req.params.file || '');
  if (!HLS_FILES.test(file)) return reply.code(404).send({ error: 'no such file' });
  const q = new URLSearchParams();
  for (const k of ['id', 'n']) {
    const v = req.query?.[k];
    if (v == null) continue;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(v))) return reply.code(400).send({ error: `bad ${k}` });
    q.set(k, String(v));
  }
  if (!q.get('id')) return reply.code(400).send({ error: 'id is required' });
  let r;
  try { r = await fetch(`${GO2RTC_URL}/api/hls/${file}?${q}`, { signal: AbortSignal.timeout(20000) }); }
  catch (e) { return reply.code(502).send({ error: 'go2rtc unreachable: ' + e.message }); }
  if (!r.ok) return reply.code(r.status === 404 ? 404 : 502).send({ error: `go2rtc HTTP ${r.status}` });
  reply.header('content-type', r.headers.get('content-type') || (file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4'));
  reply.header('cache-control', 'no-cache, no-store, must-revalidate');
  return reply.send(Buffer.from(await r.arrayBuffer()));
});

app.post('/api/cameras', async (req, reply) => {
  const user = await callerFor(req, reply, 'control'); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const inst = await getInstanceForUser(user.id);
  const scope = cameraScope(inst);
  if (!scope) return reply.code(409).send({ error: 'no running instance for this account' });
  const pid = Number(req.body?.printer_id);
  const name = String(req.body?.name || '').trim().slice(0, 60);
  // The user name and password come as they are typed; cameraSource does the encoding.
  const { source, error } = cameraSource(req.body || {});
  if (!Number.isInteger(pid) || pid < 1) return reply.code(400).send({ error: 'printer_id is required' });
  if (!name) return reply.code(400).send({ error: 'name is required' });
  if (error) return reply.code(400).send({ error });
  const row = await addCamera(scope, pid, name, source);
  resyncSoon(req.log);
  return reply.code(201).send({ id: row.id, printer_id: row.printer_id, camera_name: row.name, enabled: row.enabled });
});

app.patch('/api/cameras/:id', async (req, reply) => {
  const user = await callerFor(req, reply, 'control'); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const scope = cameraScope(await getInstanceForUser(user.id));
  if (!scope) return reply.code(409).send({ error: 'no running instance for this account' });
  const b = req.body || {};
  const patch = {};
  if (b.name !== undefined) { patch.name = String(b.name).trim().slice(0, 60); if (!patch.name) return reply.code(400).send({ error: 'name cannot be empty' }); }
  if (b.url !== undefined || b.username !== undefined || b.password !== undefined) {
    // What is not given stays: a new address keeps the sign-in, a new password the address.
    const now = await getCamera(scope, Number(req.params.id));
    if (!now) return reply.code(404).send({ error: 'no such camera' });
    const { source, error } = cameraSource(b, now.source);
    if (error) return reply.code(400).send({ error });
    patch.source = source;
  }
  if (b.enabled !== undefined) patch.enabled = Boolean(b.enabled);
  const row = await updateCamera(scope, Number(req.params.id), patch);
  if (!row) return reply.code(404).send({ error: 'no such camera' });
  resyncSoon(req.log);
  return { id: row.id, printer_id: row.printer_id, camera_name: row.name, enabled: row.enabled };
});

app.delete('/api/cameras/:id', async (req, reply) => {
  const user = await callerFor(req, reply, 'control'); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const scope = cameraScope(await getInstanceForUser(user.id));
  if (!scope) return reply.code(409).send({ error: 'no running instance for this account' });
  const row = await deleteCamera(scope, Number(req.params.id));
  if (!row) return reply.code(404).send({ error: 'no such camera' });
  resyncSoon(req.log);
  return { deleted: true };
});

// Rename or switch off a printer's own camera ('builtin') or the engine's ('engine').
app.put('/api/cameras/printer/:printerId/:kind', async (req, reply) => {
  const user = await callerFor(req, reply, 'control'); if (!user) return;
  if (ownerOnlyInTeam(req, reply, user)) return;
  const scope = cameraScope(await getInstanceForUser(user.id));
  if (!scope) return reply.code(409).send({ error: 'no running instance for this account' });
  const kind = String(req.params.kind);
  if (kind !== 'builtin' && kind !== 'engine') return reply.code(400).send({ error: 'kind is builtin or engine' });
  const pid = Number(req.params.printerId);
  if (!Number.isInteger(pid) || pid < 1) return reply.code(400).send({ error: 'bad printer id' });
  const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) || null : undefined;
  const enabled = req.body?.enabled !== undefined ? Boolean(req.body.enabled) : undefined;
  const row = await setOwnCamera(scope, pid, kind, { name, enabled });
  resyncSoon(req.log);
  return { printer_id: row.printer_id, kind: row.kind, camera_name: row.name, enabled: row.enabled };
});

// Tells the UI whether a printer can do direct WebRTC video, so it can choose
// between the peer-to-peer player and the snapshot fallback without probing.
app.get('/api/camera/capability/:printerId', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (await denyPrinter(req, reply, user, String(req.params.printerId).replace(/[^0-9]/g, ''))) return;
  const pid = Number(String(req.params.printerId).replace(/[^0-9]/g, ''));
  if (!pid) return reply.code(400).send({ error: 'bad printer id' });
  const inst = await getInstanceForUser(user.id);
  if (!inst) return reply.code(409).send({ error: 'no running instance' });
  const autoAll = await getAutomation(user.id);
  const connectorId = autoAll[pid]?.connector_id ?? null;
  const base = engineBase(inst);
  const turn = await turnCredentials();
  const relay_available = Boolean(turn.keyId && turn.token);
  if (!connectorId) {
    // The same camera list as the Cameras panel and the live view (cameras.js), so the label in the camera bar
    // can never say something the panel does not. ?stream= is the camera the viewer picked; else its first one.
    let cams = [];
    try {
      cams = (await cameraList({ base, inst, userId: user.id }, { withSource: true }))
        .filter((c) => c.printer_id === pid && c.enabled);
    } catch { /* engine down: no cameras known */ }
    const wanted = String(req.query?.stream || '');
    const cam = (wanted && cams.find((c) => c.stream_name === wanted)) || cams[0] || null;
    // A source go2rtc got nothing from the last time it was checked is shown as pictures, so the label says so.
    const src = cam?.live ? String(cam._source || '') : '';
    return {
      printer_id: pid,
      routed_via_connector: false,
      stream_name: cam?.stream_name || null,
      cameras: cams.length,
      webrtc: Boolean(src),
      webrtc_source: /^rtsps?:/i.test(src) ? 'rtsps' : (/^https?:/i.test(src) ? 'mjpeg' : (/^rtmp:/i.test(src) ? 'rtmp' : null)),
      relay_available,
      fallback: 'snapshot'
    };
  }
  let printer = null;
  try { printer = await (await fetch(`${base}/api/v1/printers/${pid}`)).json(); } catch { /* best effort */ }
  // Bambu supplies RTSPS; everything else can still go live if it exposes an
  // MJPEG webcam, which Moonraker does by default.
  const bambu = printer?.connection_type === 'bambu';
  const hasWebcam = Boolean(printer?.external_camera_url) || printer?.connection_type === 'klipper';
  return {
    printer_id: pid,
    routed_via_connector: Boolean(connectorId),
    webrtc: bambu || hasWebcam,
    webrtc_source: bambu ? 'rtsps' : (hasWebcam ? 'mjpeg' : null),
    // Direct video across CGNAT usually needs a relay; say so plainly rather
    // than letting the camera fail silently on a strict network.
    relay_available,
    fallback: 'snapshot'
  };
});

// Authenticated gateway: proxy the logged-in user's request to THEIR engine.
// Frontend calls /api/engine/<engine-path>; we resolve the user's instance and
// forward. (JSON + GET today; multipart upload proxying is a follow-up.)
// Headers of the engine's binary answers (downloads, pictures) passed on to the browser.
const ENGINE_FILE_HEADERS = ['content-disposition', 'cache-control', 'etag', 'last-modified'];

/** For someone with some of the printers: look up what a request names (team.js), and say why it stops here, or null. */
async function onAnotherPrinter(base, access, need) {
  if (!need) return null;
  if (need.refuse) return { status: 403, error: need.refuse };
  const read = new Map();
  for (const { path, ...what } of need.ask) {
    if (!read.has(path)) {
      const r = await fetch(base + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
      // What is not there the engine answers itself. Anything else unread is not let through.
      const json = r?.ok ? await r.json().catch(() => undefined) : r?.status === 404 ? null : undefined;
      if (json === undefined) return { status: 502, error: 'could not check which printer that is on' };
      read.set(path, json);
    }
    if (foundElsewhere(access, read.get(path), what)) return { status: 404, error: 'not found on your printers' };
  }
  return null;
}

app.all('/api/engine/*', async (req, reply) => {
  const enginePathForScope = req.url.replace(/^\/api\/engine/, '') || '/';
  const user = await callerFor(req, reply, scopeFor(req.method, enginePathForScope)); if (!user) return;
  if (req.apiKey && req.method !== 'GET') {
    req.log.info({ userId: user.id, keyId: req.apiKey.id, scope: req.apiKey.scope, method: req.method, path: enginePathForScope }, 'api key write');
  }
  const inst = await getInstanceForUser(user.id);
  const base = engineBase(inst);
  if (!base) return reply.code(409).send({ error: 'no running instance for this account' });
  // Keep the tenant's Spoolman attached. An engine promotion recreates the
  // engine on its primary network only; this puts it back within minutes of
  // any activity. Throttled and never awaited.
  touchSpoolman(inst.subdomain, req.log);
  const enginePath = req.url.replace(/^\/api\/engine/, '') || '/';
  const method = req.method;
  // Team mode: only the printers the hub lets this person use, and their settings only for an owner (team.js).
  const access = await printerAccess(req, user);
  const owner = await ownsFarm(req, user);
  const readPath = engineReads(enginePath);
  if (!owner) {
    if (readPath === null) return reply.code(400).send({ error: 'that address cannot be read' });
    const search = enginePath.split('?').slice(1).join('?');
    const chk = checkEngineRequest(access, { method, path: readPath, search, body: req.body, owner,
      isMultipart: /multipart/i.test(String(req.headers['content-type'] || '')) });
    if (!chk.ok) return reply.code(chk.status).send({ error: chk.error });
    if (chk.body) req.body = chk.body;
    if (!isAll(access)) {
      const stop = await onAnotherPrinter(base, access, mustLookUp(method, readPath, req.body));
      if (stop) return reply.code(stop.status).send({ error: stop.error });
    }
  }
  // Stored credentials stay with the owner (credentials.js): blank in the answers below, and here the files that
  // hold them are refused and a form that returns a blank does not save it over the real value.
  const hidden = await credentialsHidden(req, user);
  if (hidden) {
    if (holdsCredentials(enginePath)) return reply.code(403).send({ error: 'only an owner uses backups and support files' });
    if ((method === 'PATCH' || method === 'PUT') && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      const current = await fetch(base + enginePath, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
        .then((r) => (r.ok && /json/i.test(r.headers.get('content-type') || '') ? r.json() : null)).catch(() => null);
      req.body = keepHidden(req.body, current);
    }
  }
  // Trace: engine calls go to the user's CLOUD engine, not their LAN connector.
  // A LAN-discovery scan hitting this route (e.g. /discovery/scan) is therefore
  // scanning the cloud engine's network, not the user's — visible here.
  if (/discover|scan/i.test(enginePath)) {
    dbg('engine', 'LAN-discovery request routed to CLOUD engine (not connector)', { userId: user.id, method, enginePath, engineBase: base, connectorOnline: connectorOnline(user.id) });
  } else {
    dbg('engine', 'proxy -> cloud engine', { userId: user.id, method, enginePath });
  }
  const headers = { accept: req.headers['accept'] || 'application/json' };
  let body;
  if (!['GET', 'HEAD'].includes(method) && req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      // raw passthrough (multipart / binary) — keep the original content-type + boundary
      headers['content-type'] = req.headers['content-type'] || 'application/octet-stream';
      body = req.body;
    } else {
      headers['content-type'] = 'application/json';
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }
  }
  // A live camera stream (MJPEG) never ends on its own: the engine connection is closed when the browser
  // goes away, and nothing waits for its end.
  const ac = new AbortController();
  const closed = () => ac.abort();
  req.raw.once('close', closed);
  try {
    const res = await fetch(base + enginePath, { method, headers, body, signal: ac.signal });
    if (isLiveStream(res.headers.get('content-type')) && res.body) {
      reply.code(res.status);
      reply.header('content-type', res.headers.get('content-type'));
      reply.header('cache-control', 'no-store');
      // The router's nginx would otherwise hold frames back in its buffer.
      reply.header('x-accel-buffering', 'no');
      return reply.send(Readable.fromWeb(res.body).on('error', () => {}));
    }
    req.raw.off('close', closed);
    // A printer added, changed or removed changes the camera list: register its
    // cameras now rather than at the next background pass.
    if (res.ok && method !== 'GET' && /^\/api\/v1\/printers\/?(\d+\/?)?(\?|$)/.test(enginePath)) resyncSoon(req.log);
    const ct = res.headers.get('content-type');
    if ((!isAll(access) || hidden) && /json/i.test(String(ct || ''))) {
      const text = await res.text();
      let json; try { json = text ? JSON.parse(text) : null; } catch { json = undefined; }
      if (hidden && json === undefined) return reply.code(502).send({ error: 'the engine sent an answer that could not be read' });
      if (hidden) json = withoutSecrets(json);
      if (json !== undefined && isAll(access)) {
        reply.code(res.status);
        reply.header('content-type', 'application/json');
        return reply.send(JSON.stringify(json));
      }
      if (json !== undefined) {
        if (res.ok && answerHidden(access, json)) return reply.code(404).send({ error: 'printer not found' });
        reply.code(res.status);
        reply.header('content-type', 'application/json');
        return reply.send(JSON.stringify(filterEngineAnswer(access, readPath ?? enginePath.split('?')[0], json)));
      }
      reply.code(res.status);
      if (ct) reply.header('content-type', ct);
      return reply.send(text);
    }
    reply.code(res.status);
    if (ct) reply.header('content-type', ct);
    // A file keeps its own name when downloaded (the engine names it in content-disposition), and the
    // engine's caching answers stand.
    for (const h of ENGINE_FILE_HEADERS) {
      const v = res.headers.get(h);
      if (v) reply.header(h, v);
    }
    return reply.send(Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    req.raw.off('close', closed);
    if (ac.signal.aborted) return reply;
    return reply.code(502).send({ error: 'engine unreachable: ' + e.message });
  }
});

// Which inventory backend the tenant's engine is on, bringing Spoolman up (and
// moving any built-in spools into it) first if it is not there yet. The
// Filament page awaits this before reading spools, so the first visit after a
// deploy shows the migrated inventory rather than an empty one.
app.get('/api/filament-backend', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const inst = await getInstanceForUser(user.id);
  if (!inst?.subdomain) return reply.code(409).send({ error: 'no instance for this account' });
  if (!spoolmanEnabled()) return { mode: 'internal', reason: 'disabled' };
  try {
    const r = await ensureSpoolman(inst.subdomain, { attempts: 10 });
    if (r.migrated) req.log.info({ userId: user.id, report: r.report }, 'inventory moved into spoolman');
    return { mode: r.mode, reason: r.reason, detail: r.detail };
  } catch (e) {
    req.log.warn({ userId: user.id, err: e.message }, 'spoolman ensure failed');
    return { mode: 'internal', reason: 'error', detail: e.message };
  }
});

// ---- tenant model library ------------------------------------------------
// Reached ONLY through the same-origin proxy below.
//
// Until the Files tab was rewritten as native pages, the library was framed
// from its own host, and that host needed machinery of its own: a 60 second
// HMAC ticket, a 12 hour cookie saying which tenant a request belonged to, and
// a catch-all proxy keyed on the Host header. All of it existed because
// Authentik cannot complete an OAuth round trip inside an iframe, so the app
// had to carry its own authentication decision across an origin boundary.
//
// There is no second origin now and nothing is framed, so all of it is gone:
// OPHQ_VAULT_HOST, /api/vault/status, /__ophq/session, the ophq_vault cookie,
// mintVaultTicket, readVaultTicket and isVaultHost. A request to the library
// is an ordinary /api request on this origin, authenticated by the edge like
// every other one.

// ---- same-origin library proxy -------------------------------------------
// The Files tab is being rewritten as native pages on THIS origin, so the
// library has to be reachable from here rather than only from its own host.
// Same origin means no ticket, no cookie and no frame: the request arrives
// already authenticated by the edge, exactly like every other /api route.
//
// Three prefixes, because the library serves three path spaces and a page
// needs all of them:
//
//   /api/library/*        -> its API            (/api/*)
//   /api/library-file/*   -> file content       (/library-files/*)
//   /api/library-thumb/*  -> thumbnails         (/uploads/*)
//
// The library returns its own absolute URLs in payloads (/library-files/x,
// /uploads/y). Those are rewritten client-side onto these prefixes rather than
// here, because rewriting a JSON body means knowing every field that can hold
// a URL, and getting that list wrong fails silently as a broken image.
//
// This does NOT replace the library host yet. Both exist until the last page
// is native, at which point the host, the ticket and the cookie go together.
async function proxyToVault(req, reply, targetPath) {
  if (!vaultEnabled()) { reply.code(503).send({ error: 'tenant library not configured' }); return; }
  const user = await requireUser(req, reply); if (!user) return;
  const inst = await getInstanceForUser(user.id);
  if (!inst?.subdomain) return reply.code(409).send({ error: 'no instance for this account' });

  // A promotion recreates this container and silently drops the docker network
  // attachment to every library, so the first request after a deploy would
  // otherwise read as the library being down.
  await joinVaultNetwork(inst.subdomain).catch(() => {});

  const headers = { ...vaultUserHeaders(user) };
  for (const h of ['accept', 'accept-language', 'content-type', 'range', 'if-none-match']) {
    if (req.headers[h]) headers[h] = req.headers[h];
  }
  let body;
  if (!['GET', 'HEAD'].includes(req.method) && req.body !== undefined) {
    body = Buffer.isBuffer(req.body) ? req.body
      : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
  }
  try {
    const res = await fetch(vaultBase(inst.subdomain) + targetPath, {
      method: req.method, headers, body, redirect: 'manual'
    });
    reply.code(res.status);
    for (const h of ['content-type', 'cache-control', 'content-disposition', 'accept-ranges', 'content-range', 'etag', 'last-modified']) {
      const v = res.headers.get(h);
      if (v) reply.header(h, v);
    }
    return reply.send(Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    return reply.code(502).send({ error: 'library unreachable: ' + e.message });
  }
}

/** Everything after the mount point, query string included, unmodified. */
function vaultRest(req, mount) {
  const i = req.url.indexOf(mount);
  return req.url.slice(i + mount.length);
}

app.all('/api/library/*', async (req, reply) =>
  proxyToVault(req, reply, '/api/' + vaultRest(req, '/api/library/')));

app.all('/api/library-file/*', async (req, reply) =>
  proxyToVault(req, reply, '/library-files/' + vaultRest(req, '/api/library-file/')));

app.all('/api/library-thumb/*', async (req, reply) =>
  proxyToVault(req, reply, '/uploads/' + vaultRest(req, '/api/library-thumb/')));

// Is there a library for this tenant at all? The native pages ask this before
// rendering, and fall back to the engine file list when the answer is no, so a
// deployment without the image degrades rather than breaking the tab.
app.get('/api/library-status', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  if (!vaultEnabled()) return { available: false };
  const inst = await getInstanceForUser(user.id);
  if (!inst?.subdomain) return { available: false };
  ensureVault(user.id, inst.subdomain, user.email).catch(() => {});
  return { available: true };
});

// Mesh integrity for the Files tab.
//
// The check itself lives in the engine, because the vault is a fork we merge
// upstream into and every column added there is a conflict carried forever.
// The engine and the vault are two indexes over the SAME bucket, mounted at
// different paths, so the join key is the path relative to each one's mount
// root. Neither side knows the other's file ids, and hashes are not stored on
// the vault side, so path is what there is.
//
// Returns a map of relative path -> report, which is what the Files tab can
// actually look up: it holds vault library_paths and nothing else.
const ENGINE_BUCKET_MOUNT = process.env.OPHQ_ENGINE_BUCKET_MOUNT_TARGET || '/app/external/bucket';
const VAULT_LIBRARY_MOUNT = '/library';

function relativeToMount(absolute, mount) {
  if (typeof absolute !== 'string') return null;
  if (!absolute.startsWith(mount)) return null;
  return absolute.slice(mount.length).replace(/^\/+/, '');
}

/** Strip the vault's mount prefix off a library_path so the FE can look it up. */
export function vaultPathKey(libraryPath) {
  return relativeToMount(libraryPath, VAULT_LIBRARY_MOUNT);
}

app.get('/api/library-integrity', async (req, reply) => {
  const user = await requireUser(req, reply); if (!user) return;
  const inst = await getInstanceForUser(user.id);
  const base = engineBase(inst);
  // Not an error. A deployment without a running engine has no reports, and the
  // tab should render without badges rather than show a failure.
  if (!base) return { enabled: false, results: {} };
  try {
    const r = await fetch(base + '/api/v1/library/mesh-integrity', { headers: { accept: 'application/json' } });
    if (!r.ok) return { enabled: false, results: {} };
    const d = await r.json();
    const results = {};
    for (const entry of Object.values(d.results || {})) {
      const key = relativeToMount(entry.path, ENGINE_BUCKET_MOUNT);
      if (!key) continue;
      results[key] = {
        status: entry.status,
        checked: entry.checked,
        findings: entry.findings || [],
        stats: entry.stats || {},
        reason: entry.reason || null
      };
    }
    return { enabled: !!d.enabled, results };
  } catch {
    return { enabled: false, results: {} };
  }
});

// ---- boot ---------------------------------------------------------------
try {
  await migrate();
  await migrateCameras();
  await migrateFilaments(pool);
  // Wrap console FIRST: the restore below logs its own result, and installing
  // the wrapper afterwards meant those lines were the one thing that never
  // shipped -- the log claimed nothing about shipping while shipping worked.
  for (const level of ['log', 'warn', 'error']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      orig(...args);
      try { shipServer(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); } catch { /* never break logging */ }
    };
  }
  // Restore configured log destinations so shipping survives a restart. Both
  // scopes are opt-in: an unconfigured deployment ships nothing anywhere.
  try {
    const serverUrl = await getAppSetting('server_log_url', '');
    if (serverUrl) {
      setSink('server', serverUrl, { job: 'openprinthq-control-plane', scope: 'server' });
      console.log(`[logship] server logs -> ${serverUrl}`);
    }
    for (const row of await listUserLogSinks()) {
      setSink(`tenant:${row.user_id}`, row.url, { job: 'openprinthq-instance', scope: 'tenant', instance: String(row.user_id) });
    }
  } catch (e) { console.error('[logship] restore failed', e.message); }
  if (!gatewayConfigured()) console.warn('OPHQ_GATEWAY_SECRET is not set: nobody can sign in through the proxy. Set it here and in the proxy (docs/single-tenant.md).');
  reconcileRoutes().catch((e) => console.error('reconcileRoutes', e.message));
  // Bring every tenant's Spoolman up after a deploy, one at a time, so engines
  // recreated by a promotion are reattached before anyone opens the app.
  if (spoolmanEnabled()) {
    (async () => {
      for (const i of await listAllInstances()) {
        if (!i.subdomain) continue;
        try {
          const r = await ensureSpoolman(i.subdomain, { force: true, attempts: 20 });
          console.log(`[spoolman] ${i.subdomain}: ${r.mode}${r.migrated ? ' (migrated)' : ''}${r.reason ? ' ' + r.reason : ''}`);
        } catch (e) { console.error(`[spoolman] ${i.subdomain}: ${e.message}`); }
      }
    })().catch((e) => console.error('[spoolman] boot reconcile', e.message));
  }
  // Single-tenant: register every printer camera with go2rtc now, and keep them healthy.
  startCameraSync({ engine: singleTenantEngine, log: app.log });
  // Filaments that changed, failed, or have a new kind of printer to go to.
  filaments.start();
  // Resume + drive any running temperature-staggered batches.
  startOrchestrator(8000);
  await app.listen({ host: '0.0.0.0', port: PORT });
  // Q9: retried a few times while the engine starts beside the farm.
  (async () => {
    for (let i = 0; i < 10; i++) {
      await connectSharedDesktopOnce(app.log).catch(() => {});
      const c = await desktopConnection(inboxFor(desktopSettings(), null)).catch(() => null);
      if (!c || c.connected || c.pending) return;
      await new Promise((r) => setTimeout(r, 30000));
    }
  })();
  app.log.info(`control-plane listening on ${PORT}`);
  shipServer(`control-plane started, listening on ${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
