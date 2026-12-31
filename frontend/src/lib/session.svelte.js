import { api, setCurrency } from './api.js';

// Who is signed in, which team they are acting for, and what their role allows.
export const session = $state({ me: null, loaded: false, noTeam: false });

export async function loadMe() {
  try { const me = await api.get('/api/me'); setCurrency(me?.currency); session.me = me; session.noTeam = false; }
  catch (e) { session.me = null; session.noTeam = e?.status === 403 && e?.message === 'no_team'; }
  session.loaded = true;
  return session.me;
}

const LEGACY = { read: 'view', write: 'models', admin: 'settings' };
export const can = (perm) => !!session.me?.perms?.includes(LEGACY[perm] || perm);

// What someone reads where their printers would be, until an owner picks some (session.me.no_printers).
export const NO_PRINTERS = 'You have no printers yet. An owner picks them for you on the People page.';

export async function switchTeam(team) {
  await api.post('/api/me/team', { team });
  location.href = '/';
}

export const ROLE_LABEL = { viewer: 'Viewer', member: 'Member', admin: 'Admin', owner: 'Owner' };
export const ROLE_HELP = {
  viewer: 'looks at everything, the print farm included, changes nothing',
  member: 'models, slicing, stock and the print farm',
  admin: 'also the store, deleting, licenses, settings, connected services and API keys',
  owner: 'everything, including inviting people and setting their permissions'
};
// Where the installer opens for every owner (the team's owners_open_installer), the role says so wherever it is picked.
export const roleHelp = (r, team) => ROLE_HELP[r] + (r === 'owner' && team?.owners_open_installer
  ? ", and changing the installation's own settings, updates and backups" : '');
