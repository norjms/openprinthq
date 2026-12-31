// A print farm for the Settings page: answers what the farm's settings cards ask at /apps/farm/api, keeps what they save,
// and says who is asking. Nothing here is a real farm, printer or account.
export const ROLES = {
  owner: { perms: ['view', 'models', 'slice', 'inventory', 'store', 'delete', 'licenses', 'settings', 'connections', 'api_keys', 'invite', 'people', 'team', 'farm_queue', 'farm_control'], farm: { isOwner: true, rights: ['watch', 'queue', 'control', 'inventory'] }, change: true },
  admin: { perms: ['view', 'models', 'slice', 'inventory', 'store', 'delete', 'licenses', 'settings', 'connections', 'api_keys', 'farm_queue', 'farm_control'], farm: { rights: ['watch', 'queue', 'control', 'inventory'] }, change: true },
  member: { perms: ['view', 'models', 'slice', 'inventory', 'farm_queue', 'farm_control'], farm: { rights: ['watch', 'queue', 'control', 'inventory'] }, change: false },
  'farm control only': { perms: ['view', 'farm_queue', 'farm_control'], farm: { rights: ['watch', 'queue', 'control'] }, change: false },
  viewer: { perms: ['view'], farm: { rights: ['watch'] }, change: false }
};

const J = (route, json, status = 200) => route.fulfill({ status, json });
/** What the real hub answers. A page can still be asking when its test is over: that is nobody's fault. */
const real = async (route) => { try { return await (await route.fetch()).json(); } catch { return null; } };

/** Sets the page up as someone with this role, on a hub with a farm at /apps/farm. Gives the farm's state and what was
 *  sent to either server: { engine, sent }. */
export async function standIn(page, role = 'owner', { farm = 'here' } = {}) {
  const who = ROLES[role];
  const sent = [];
  const engine = { currency: 'USD', energy_cost_per_kwh: '0.15', energy_price_source: 'fixed', energy_price_times: '', queue_no_new_jobs: '',
    finish_photo_moment: 'best', finish_photo_delay_seconds: 10, obico_enabled: false, obico_ml_url: '', obico_sensitivity: 'medium', obico_action: 'notify', obico_poll_interval: 10, obico_enabled_printers: '' };
  const kept = { circuits: { 1: 'Circuit A' }, log_url: '', server_log_url: '', appearance: { branding: { siteName: 'Workshop farm' }, printerSections: { order: ['camera'] } }, names: [{ vendor: 'bambu', code: 'O1D', friendly_name: 'H2D', locked: true }] };

  await page.route('**/api/me', async (r) => {
    if (new URL(r.request().url()).pathname !== '/api/me') return r.fallback();
    const me = await real(r);
    return me && J(r, { ...me, perms: who.perms, team: { ...me.team, role: ROLES[role] && ['owner', 'admin', 'member', 'viewer'].includes(role) ? role : 'member' } });
  });
  await page.route('**/api/nav/v1*', async (r) => {
    const d = await real(r);
    if (!d) return;
    d.farm = { kind: 'openprinthq', label: 'Farm', app: farm === 'elsewhere' ? 'https://farm.example' : new URL(r.request().url()).origin + '/apps/farm' };
    return J(r, d);
  });
  await page.route('**/api/crafts/v1', async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const d = await real(r);
    return d && J(r, { ...d, can_change: who.change });
  });
  // What the hub itself is sent, so that a test can look at it.
  page.on('request', (q) => { const p = new URL(q.url()).pathname; if (q.method() !== 'GET' && p.startsWith('/api/')) sent.push([q.method(), p, q.postDataJSON()]); });

  await page.route('**/apps/farm/api/**', (r) => {
    const q = r.request(), p = new URL(q.url()).pathname.replace('/apps/farm/api', ''), m = q.method();
    if (farm === 'away') return J(r, { error: 'the farm is starting' }, 502);
    const body = m === 'GET' ? null : q.postDataJSON();
    if (m !== 'GET') sent.push([m, p, body]);
    const e = p.startsWith('/engine/api/v1') ? p.slice('/engine/api/v1'.length) : null;
    if (p === '/me') return J(r, { id: 1, email: 'sam@example.com', displayName: 'Sam', hasAccount: true, team: true, ...who.farm });
    if (p === '/appearance') { if (m === 'PUT') kept.appearance = body; return J(r, { config: kept.appearance }); }
    if (p === '/printer-circuits') { if (m === 'PUT') kept.circuits = body; return J(r, kept.circuits); }
    if (p === '/integration-token') return J(r, { token: 'example-token-not-real' });
    if (p === '/settings/logging') { if (m === 'PUT') kept.log_url = body.log_url; return J(r, { log_url: kept.log_url }); }
    if (p === '/admin/settings') { if (m === 'PUT' && 'server_log_url' in body) kept.server_log_url = body.server_log_url; return J(r, { cf_turn: { configured: false, key_id_hint: null }, server_log_url: kept.server_log_url }); }
    if (p === '/admin/model-names') return J(r, { model_names: kept.names });
    if (p === '/admin/summary') return J(r, {});
    if (p === '/admin/users') return J(r, { users: [{ email: 'sam@example.com', display_name: 'Sam', subdomain: 'workshop', instance_status: 'running', created_at: '2026-07-25T14:14:00Z' }] });
    if (p === '/admin/instances') return J(r, { instances: [{ id: 'a', user_email: 'sam@example.com', subdomain: 'workshop', status: 'running', stats: { printersTotal: 2, printersOnline: 2, activeJobs: 1 }, features: {}, created_at: '2026-07-25T14:14:00Z' }] });
    if (p === '/admin/features') return J(r, { features: [] });
    if (p === '/access-keys') return J(r, []);
    if (p === '/api-keys') return J(r, m === 'POST' ? { token: 'ophqk_example_not_real', label: body.label, scope: body.scope } : []);
    if (e === '/settings') { if (m === 'PATCH') Object.assign(engine, body); return J(r, engine); }
    if (e === '/printers' || e === '/printers/') return J(r, [{ id: 1, name: 'H2D' }, { id: 2, name: 'MK4S' }]);
    if (e === '/notifications/') return J(r, []);
    if (e === '/obico/status') return J(r, { is_running: false });
    if (e === '/ha-sensors/overview') return J(r, [{ id: 3, printer_id: 1, name: 'Dry box', kind: 'numeric', unit: '%', state: '18', reachable: true, entity_id: 'sensor.dry_box' }]);
    if (e === '/inventory/locations') return J(r, []);
    if (e === '/cloud/status') return J(r, { is_authenticated: false });
    if (e === '/orca-cloud/status') return J(r, { connected: false });
    if (e === '/api-keys/') return J(r, []);
    if (e === '/chat-agent/config') return J(r, { enabled: false, discord_enabled: false, discord_allowed_channels: [], discord_allowed_guilds: [], allow_dms: false, discord_bot_token_set: false });
    if (e?.startsWith('/chat-agent/links')) return J(r, []);
    if (e === '/system/live') return J(r, { cpu: { percent: 12, count: 8, load: 0.9, temperature_c: 47 }, memory: { percent_used: 41, used_bytes: 13e9, total_bytes: 32e9 }, disk: { percent_used: 38, free_bytes: 310e9, total_bytes: 500e9 }, network: { received_per_second: 120000, sent_per_second: 48000, scope: 'container' } });
    if (e === '/system/info') return J(r, { app: { version: '1.0' }, system: { uptime_formatted: '4 days', platform: 'Linux', platform_release: '6.8', architecture: 'x86_64' }, database: { version: 'PostgreSQL 16' }, storage: { database_size_formatted: '64 MB', archive_size_formatted: '2.1 GB' }, printers: { connected: 2, total: 2 } });
    return J(r, {});
  });
  return { engine, kept, sent };
}
