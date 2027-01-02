// The one Settings page: its groups, and every setting's card with the words people look for it by. A card is shown to
// people who may change it, and the server it saves to checks that again. The farm's cards are the farm's own components
// (farm/web/src/lib/components), fetched only when a group that has them is opened, and only when the farm is here.
import DoneSound from '#lib/DoneSound.svelte';
import SidebarPages from '#lib/SidebarPages.svelte';
import PhonePush from '#lib/farm/PhonePush.svelte';
import Updates from '#lib/tabs/Updates.svelte';
import Appearance from './Appearance.svelte';
import PlateChecks from './PlateChecks.svelte';
import PrintWarnings from './PrintWarnings.svelte';
import Slicing from './Slicing.svelte';
import Switches from './Switches.svelte';
import UnitCosts from './UnitCosts.svelte';
import AlertWays from './AlertWays.svelte';
import StoreOrders from './StoreOrders.svelte';
import ShopLogo from './ShopLogo.svelte';
import LicenseWatch from './LicenseWatch.svelte';
import SiteAccounts from './SiteAccounts.svelte';
import ApiKeys from './ApiKeys.svelte';
import ClaudeConnector from './ClaudeConnector.svelte';
import Installer from './Installer.svelte';
import TimeZone from './TimeZone.svelte';
import Crafts from './Crafts.svelte';
import DesktopFiles from './DesktopFiles.svelte';

export const GROUPS = [
  { id: 'you', name: 'Just for you', about: 'Only you see these, on every device you sign in on.' },
  { id: 'printing', name: 'Printing', about: 'What happens before, during and after a print, for everyone.' },
  { id: 'slicing', name: 'Slicing', about: 'When models are sliced, and which slices wait for a look.' },
  { id: 'costs', name: 'Costs', about: 'What filament, printer time and electricity cost you.' },
  { id: 'sensors', name: 'Sensors', about: 'Doors, dry boxes and temperatures, and other dashboards.' },
  { id: 'alerts', name: 'Alerts', about: 'What you and your team are told, and how.' },
  { id: 'shop', name: 'Shop and orders', about: 'How orders become prints, and your name and logo.' },
  { id: 'accounts', name: 'Accounts and model sites', about: 'Sign-ins the hub and the farm use.' },
  { id: 'keys', name: 'Keys and other apps', about: 'Keys for scripts and programs. A key can never do more than you.' },
  { id: 'updates', name: 'Updates and backups', about: 'New versions, and the installer.' },
  { id: 'installation', name: 'This installation', about: 'The hub as a whole: its clock, its machine and what it is for.' }
];

const perm = (p) => (a) => a.can(p);
const change = (a) => a.change;
const control = (a) => !!a.farm?.control;
const owner = (a) => !!a.farm?.owner;
const onFarm = (a) => !!a.farm;

export const SECTIONS = [
  { id: 'appearance', group: 'you', title: 'Appearance', words: 'theme color colors accent background tint dark palette glass solid reduce transparency text size font larger letters zoom accessibility underline links focus outline click targets motion animation contrast', part: Appearance },
  { id: 'done-sound', group: 'you', title: 'Sound when a print is done', words: 'noise beep audio bell finished', part: DoneSound },
  { id: 'sidebar', group: 'you', title: 'Your sidebar', words: 'menu pages hide show navigation', part: SidebarPages, wide: true },

  { id: 'plate-checks', group: 'printing', title: 'Plate checks and starts', words: 'plate clear ready staggered start stagger minutes turnaround timeline heat up together', who: perm('settings'), part: PlateChecks },
  { id: 'print-warnings', group: 'printing', title: 'Warnings during a print', words: 'low filament spool grams door open enclosure abs asa materials', who: perm('settings'), part: PrintWarnings },
  { id: 'no-new-jobs', group: 'printing', title: 'Hours without new jobs', words: 'night quiet hours queue wait start time', who: control, farm: () => import('farm-web/components/NoNewJobs.svelte') },
  { id: 'power-circuits', group: 'printing', title: 'Power circuits', words: 'breaker fuse heat up stagger batch electricity outlet', who: owner, farm: () => import('farm-web/components/PowerCircuits.svelte') },
  { id: 'finish-photo', group: 'printing', title: 'Photo at the end of a print', words: 'camera picture snapshot finish last layer', who: control, farm: () => import('farm-web/components/FinishPhoto.svelte') },
  { id: 'failure-watch', group: 'printing', title: 'Watch prints for failures (Obico)', words: 'ai failure detection spaghetti camera pause obico', who: control, farm: () => import('farm-web/components/ObicoSettings.svelte') },
  { id: 'printer-names', group: 'printing', title: 'Names of printer models', words: 'printer names model code friendly name lock', who: owner, farm: () => import('farm-web/components/PrinterNames.svelte'), wide: true },

  { id: 'slicing', group: 'slicing', title: 'Slicing', words: 'pause slicing filament brand bambu match automatically new models nightly overnight approve review tolerance', who: perm('settings'), part: Slicing },
  { id: 'farm-files', group: 'slicing', title: 'Print files in the farm', words: 'store 3mf g-code library mirror files', who: perm('settings'), part: Switches,
    props: { id: 'farm-files', title: 'Print files in the farm', about: 'For everyone in this hub.', items: [
      ['farm_mirror_library', 'Store 3MF and G-code files in the farm', "Every model's 3MF and G-code files are copied into the farm's library under team name, category and model.", 'mirror']] } },

  { id: 'unit-costs', group: 'costs', title: 'Cost per unit', words: 'filament price per kg printer hourly rate material prices money', who: perm('settings'), part: UnitCosts },
  { id: 'electricity', group: 'costs', title: 'Currency and electricity', words: 'currency dollar euro kwh energy power price night rate time of day tariff', who: control, farm: () => import('farm-web/components/Electricity.svelte') },

  { id: 'sensors', group: 'sensors', title: 'Sensors', words: 'home assistant esphome mqtt broker temperature humidity door dry box connections', who: control, farm: () => import('farm-web/components/SensorsPanel.svelte'), wide: true },
  { id: 'dashboards', group: 'sensors', title: 'Show the farm on another dashboard', words: 'homepage home assistant prometheus grafana token metrics integration widget', who: owner, farm: () => import('farm-web/components/Dashboards.svelte'), wide: true },

  { id: 'phone-alerts', group: 'alerts', title: 'Phone app notifications', words: 'push relay phone iphone android email instead test', part: PhonePush, wide: true },
  { id: 'alert-ways', group: 'alerts', title: 'Which alerts go where', words: 'email ntfy telegram slack channels quiet hours urgent night', who: perm('settings'), part: AlertWays, wide: true },
  { id: 'farm-alerts', group: 'alerts', title: 'Print events to other services', words: 'other ways alerts discord webhook telegram email smtp pushover ntfy notification channel', who: control, farm: () => import('farm-web/components/NotificationSettings.svelte'), wide: true },
  { id: 'discord', group: 'alerts', title: 'Discord bot', words: 'chat bot token discord ask link code', who: owner, farm: () => import('farm-web/components/DiscordBot.svelte'), wide: true },

  { id: 'store-orders', group: 'shop', title: 'Store orders', words: 'woocommerce shopify etsy routing send to printers ship within days due retry failed test orders', who: perm('settings'), part: StoreOrders },
  { id: 'automation', group: 'shop', title: 'Stock and products', words: 'automation deduct parts inventree complete hide products license expiry ends approved slice go live', who: perm('settings'), part: Switches,
    props: { id: 'automation', title: 'Stock and products', about: 'For everyone in this hub. What the hub does with your store by itself.', items: [
      ['consume_parts_on_complete', 'Deduct parts when orders complete', 'Removes per-unit parts from InvenTree stock when WooCommerce marks the order completed. Filament is tracked by Spoolman.', 'consume'],
      ['hide_on_license_expiry', 'Hide products when a commercial license ends', 'When a membership you sell under passes its end date, its live products are hidden on the store automatically. Off: you get an email and decide.', 'hide on expiry'],
      ['require_approved_slice', 'Go live only with an approved slice', "A product can't go live on the store until the default printer has an approved print file.", 'require approved slice']] } },
  { id: 'logo', group: 'shop', title: "Your shop's logo", words: 'brand wordmark picture svg png phone app reports license page', who: change, part: ShopLogo },
  { id: 'branding', group: 'shop', title: 'Name on reports', words: 'branding site name tagline trademark contact favicon browser tab report license page', who: owner, farm: () => import('farm-web/components/BrandingEditor.svelte') },

  { id: 'bambu', group: 'accounts', title: 'Bambu account', words: 'bambu lab cloud sign in access code presets', who: owner, farm: () => import('farm-web/components/BambuAccount.svelte') },
  { id: 'orca-cloud', group: 'accounts', title: 'Orca Cloud account', words: 'orcaslicer orca cloud presets connect sign in', who: owner, farm: () => import('farm-web/components/OrcaCloudAccount.svelte') },
  { id: 'site-accounts', group: 'accounts', title: 'Model sites', words: 'thingiverse cults3d creality cloud thangs myminifactory token login', who: perm('settings'), part: SiteAccounts },
  { id: 'license-watch', group: 'accounts', title: 'Licenses and imports', words: 'printables makerworld license watch check deleted models import again blocklist', who: perm('settings'), part: LicenseWatch },

  { id: 'api-keys', group: 'keys', title: 'API keys', words: 'hub api key script n8n automation bearer ahk', who: perm('api_keys'), part: ApiKeys },
  { id: 'claude', group: 'keys', title: 'Claude connector', words: 'claude mcp connector ai apps connected', who: perm('api_keys'), part: ClaudeConnector },
  { id: 'farm-keys', group: 'keys', title: 'Farm keys', words: 'integration keys access key browser extension add-on download capture tag writer ophqk scope read submit control status feed n8n script', who: onFarm, farm: () => import('farm-web/components/IntegrationKeys.svelte') },
  { id: 'engine-keys', group: 'keys', title: 'Old engine keys', words: 'print engine key revoke', who: owner, farm: () => import('farm-web/components/ApiKeys.svelte') },

  { id: 'updates', group: 'updates', title: 'Updates', words: 'version release train beta stable nightly automatic update now check', part: Updates, who: (a) => a.change || a.can('settings'), wide: true },
  { id: 'installer', group: 'updates', title: 'Backups and the installer', words: 'backup restore manage apps installed hub name address machine updates', who: (a) => a.installer, part: Installer, wide: true },

  { id: 'time-zone', group: 'installation', title: 'Time zone', words: 'clock hours time zone quiet hours nightly', who: perm('settings'), part: TimeZone },
  { id: 'crafts', group: 'installation', title: 'Crafts', words: '3d printing laser sublimation graphic art menu', who: change, part: Crafts },
  { id: 'desktop-files', group: 'installation', title: 'Files in the desktop apps', words: 'orcaslicer browser upload download desktop files panel', who: change, part: DesktopFiles },
  { id: 'machine', group: 'installation', title: 'How the machine is doing', words: 'system processor cpu memory disk space temperature network version uptime database', who: control, farm: () => import('farm-web/components/SystemPanel.svelte'), wide: true },
  { id: 'camera-relay', group: 'installation', title: 'Cameras from outside', words: 'turn relay cloudflare webrtc remote camera away from home', who: owner, farm: () => import('farm-web/components/CameraRelay.svelte') },
  { id: 'logs', group: 'installation', title: 'Logs', words: 'logging loki syslog grafana server', who: owner, farm: () => import('farm-web/components/FarmLogs.svelte') },
  { id: 'farm-accounts', group: 'installation', title: 'Farm accounts', words: 'instances storage quota limit features users', who: owner, farm: () => import('farm-web/components/FarmAccounts.svelte'), wide: true }
];

/** Settings that belong to one page and stay on it: the search finds them too. */
export const ELSEWHERE = [
  { title: 'People and what they may do', where: 'People', href: '/people', words: 'invite role permission owner admin member viewer printers' },
  { title: 'Stores, mail and other connections', where: 'Connections', href: '/connections', words: 'woocommerce shopify etsy smtp email server spoolman inventree manyfold ntfy telegram slack', who: perm('connections') },
  { title: 'Phones, TVs and the browser add-on', where: 'Devices', href: '/devices', words: 'pair code phone tv clipper extension' },
  { title: 'Which alerts reach you', where: 'Alerts', href: '/alerts', words: 'my alerts choose off' },
  { title: 'How the queue picks and starts jobs', where: 'Print queue, Settings', href: '/apps/farm/app/queue', words: 'wait cleared plate shortest first keep bed warm match queue settings assign', who: control },
  { title: "One printer's settings", where: 'Printers', href: '/apps/farm/app/printers', words: 'printer name address access code camera plug nozzle note hardware', who: control },
  { title: 'What a custom print costs', where: 'Quotes, Settings', href: '/quotes', words: 'quote price margin markup setup fee' },
  { title: 'Slicer printers and presets', where: 'Slicing', href: '/slicing?tab=printers', words: 'printer profile process preset nozzle hourly rate default printer' },
  { title: 'Which filaments count as the same', where: 'Filament', href: '/apps/farm/app/filament/same', words: 'match material groups color same', who: onFarm },
  { title: 'Filament prices', where: 'Filament', href: '/apps/farm/app/filament/prices', words: 'spool price cost brand', who: onFarm },
  { title: "Loose files: where they are kept", where: 'Models, Loose files', href: '/apps/farm/app/files', words: 'library storage folder scan', who: onFarm },
  { title: 'Two-factor sign-in', where: 'your own menu, top right', href: '/account/two-factor', words: 'two factor 2fa code authenticator password security', out: true, who: (a) => a.twoFactor },
  { title: 'Change password', where: 'your own menu, top right', href: '/account/password/change', words: 'password sign in security', out: true }
];

// Where the tabs of the three old settings pages went.
const OLD = { general: 'you', look: 'you', crafts: 'installation', system: 'installation', admin: 'installation', sites: 'accounts', printers: 'printing', names: 'printing', discord: 'alerts' };

// Cards that are gone, and the one that does their work now.
export const MOVED = { 'extension-keys': 'farm-keys' };

export const sectionOf = (id) => SECTIONS.find((s) => s.id === (MOVED[id] || id)) || null;

/** The group an address means: its #section says it first, then ?tab=, old names included. */
export function groupOf(tab, hash) {
  const s = sectionOf((hash || '').replace(/^#/, ''));
  const id = s?.group || OLD[tab] || tab;
  return GROUPS.some((g) => g.id === id) ? id : 'you';
}

/** What this person may change, given access (store.svelte.js) and their permissions. */
export const mine = (list, a) => list.filter((s) => !s.who || s.who(a));

/** The settings a few typed words mean, best first: every word has to be in the title, the group or the words. */
export function find(q, a) {
  const ask = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!ask.length) return [];
  const rows = [
    ...mine(SECTIONS, a).map((s) => { const g = GROUPS.find((x) => x.id === s.group); return { ...s, where: g.name, href: `/settings?tab=${g.id}#${s.id}` }; }),
    ...mine(ELSEWHERE, a).map((s) => ({ ...s, id: s.href, else: true }))
  ];
  const score = (r) => {
    const title = r.title.toLowerCase(), all = `${title} ${r.where.toLowerCase()} ${r.words}`;
    if (!ask.every((w) => all.includes(w))) return 0;
    return 1 + ask.filter((w) => title.includes(w)).length * 2 + (r.else ? 0 : 1);
  };
  return rows.map((r) => [score(r), r]).filter(([n]) => n).sort((x, y) => y[0] - x[0]).map(([, r]) => r);
}
