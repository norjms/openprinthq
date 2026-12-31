// Farm > Settings > Phone app notifications: the disclaimer from the relay's own status, a person's choice and
// phones, and the installation switch. The push answers are stood in for.
import { test, expect } from '@playwright/test';

const STATE = {
  mode: 'on', relay_url: 'https://push.example.com', available: true, choice: 'on', mapping_in_app: true,
  this_device: null,
  devices: [{ id: 3, platform: 'apns', label: "James's iPhone", app_version: '0.9.0', created_at: '2026-11-16T18:00:00Z',
    last_seen_at: '2026-11-16T18:00:00Z', last_sent_at: '2026-11-16T19:10:00Z', last_error: null }],
  disclaimer: {
    title: 'How phone notifications work',
    points: [
      'Your hub encrypts every notification for your phone before it leaves the hub. Only this phone has the key that opens it; it is made on the phone and never leaves it.',
      'The push relay (push.example.com) passes the sealed message to Apple or Google. It cannot read it, and neither can Apple, Google or whoever runs the relay.',
      'The relay keeps nothing: no database, no files, no record of who sent what. It sees your phone\'s push address and the size of each message while passing it on.',
      'Your hub keeps your phone\'s public key and push address so it can reach you, and forgets them when you turn notifications off or remove the phone.',
      'This relay is in testing and writes one line per delivery (time, a short code for the phone, size, result; never the message). That log is turned off for general use.',
      'Rather not use the relay? Choose email instead: your alerts come by email from your hub, and filament mapping stays on the hub\'s web pages.'
    ],
    relay: 'https://push.example.com',
    relay_status: { reachable: true, version: '0.1.0', delivery_log: true },
    source: 'https://github.com/norjms/openprinthq-push-relay'
  }
};

test('phone notifications panel', async ({ page }, info) => {
  let state = structuredClone(STATE);
  await page.route('**/api/push/state', (r) => r.fulfill({ json: state }));
  await page.route('**/api/push/choice', async (r) => {
    state = { ...state, choice: r.request().postDataJSON().choice, devices: [], mapping_in_app: false };
    return r.fulfill({ json: state });
  });
  await page.route('**/api/farm', (r) => r.fulfill({ json: {
    printers: [{ name: 'H2D', online: true, busy: false }], checks: [], queue: [], timeline: [], plates: [], history: [],
    maintenance: [] } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  const ev = { print_done: 'Print finished, plate waiting', alarm: 'Printer alarm', order_new: 'New paid order' };
  await page.route('**/api/farm/settings', (r) => r.fulfill({ json: {
    plate_checks: true, order_routing: 'hub', ship_within_days: 5, max_retries: 1, route_test_orders: false,
    stagger_minutes: 0, turnaround_minutes: 5, channels: ['push', 'email', 'ntfy', 'telegram', 'slack'],
    channels_configured: ['push', 'email'], urgent_events: ['alarm'], alert_events: ev,
    alert_rules: { events: { print_done: ['push'], alarm: ['push', 'email'], order_new: ['push'] },
      quiet_start: '22:00', quiet_end: '07:00', timezone: 'America/Chicago', quiet_mode: 'urgent' } } }));
  await page.goto('/farm?view=settings');
  const panel = page.getByTestId('phone-push');
  await expect(panel.getByText('How phone notifications work')).toBeVisible();
  await expect(panel.getByText('It cannot read it')).toBeVisible();
  await expect(panel.getByText("James's iPhone")).toBeVisible();
  await expect(panel.getByText('delivery log on (testing)')).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  if (process.env.SHOTS_DIR) await panel.screenshot({ path: `${process.env.SHOTS_DIR}/phone-push-${info.project.name}.png` });
  // The phone app first; the other ways only when they are set up.
  const ways = page.getByTestId('alert-ways');
  await expect(ways.getByRole('columnheader')).toHaveText(['', '', 'Other ways', 'Alert', 'Phone app', 'Email']);
  await expect(ways.getByText('Can be added under Connections: ntfy, Telegram, Slack.')).toBeVisible();
  await expect(ways.getByLabel('Printer alarm: Email')).toBeChecked();
  expect((await panel.boundingBox()).y).toBeLessThan((await ways.boundingBox()).y);
  if (process.env.SHOTS_DIR) await ways.screenshot({ path: `${process.env.SHOTS_DIR}/alert-ways-${info.project.name}.png` });
  await panel.getByLabel('Email instead, and map filament on the web').check();
  await expect(panel.getByText("James's iPhone")).toHaveCount(0);
});

test('no other way set up: only the phone app stands in the table', async ({ page }) => {
  await page.route('**/api/push/state', (r) => r.fulfill({ json: STATE }));
  await page.route('**/api/farm', (r) => r.fulfill({ json: { printers: [], checks: [], queue: [], timeline: [], plates: [], history: [], maintenance: [] } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  await page.route('**/api/farm/settings', (r) => r.fulfill({ json: {
    plate_checks: true, order_routing: 'hub', ship_within_days: 5, max_retries: 1, route_test_orders: false, stagger_minutes: 0, turnaround_minutes: 5,
    channels: ['push', 'email', 'ntfy', 'telegram', 'slack'], channels_configured: ['push'], urgent_events: [], alert_events: { alarm: 'Printer alarm' },
    alert_rules: { events: { alarm: ['push', 'ntfy'] }, quiet_start: '22:00', quiet_end: '07:00', timezone: 'America/Chicago', quiet_mode: 'urgent' } } }));
  await page.goto('/farm?view=settings');
  const ways = page.getByTestId('alert-ways');
  await expect(ways.getByRole('columnheader')).toHaveText(['Alert', 'Phone app']);
  await expect(ways.getByRole('button', { name: 'Send a test' })).toHaveCount(0);
});

test('without a mail server the page says that no alert can come by email', async ({ page }) => {
  await page.route('**/api/push/state', (r) => r.fulfill({ json: { ...STATE, mail: false } }));
  await page.route('**/api/farm', (r) => r.fulfill({ json: { printers: [], checks: [], queue: [], timeline: [], plates: [], history: [], maintenance: [] } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  await page.route('**/api/farm/settings', (r) => r.fulfill({ json: { plate_checks: true, order_routing: 'hub', channels: ['push', 'email'], channels_configured: ['push'], urgent_events: [], alert_events: {},
    alert_rules: { events: {}, quiet_start: '22:00', quiet_end: '07:00', timezone: 'Europe/Berlin', quiet_mode: 'urgent' } } }));
  await page.goto('/farm?view=settings');
  const panel = page.getByTestId('phone-push');
  await expect(panel.getByTestId('no-mail')).toContainText('no mail server');
  await expect(panel.getByLabel('Email instead, and map filament on the web')).toBeDisabled();
});

test('a new hub learns its time zone from the first person who may change settings', async ({ page }) => {
  const put = [];
  let known = false, perms = ['view', 'settings'];
  await page.route('**/api/me', async (r) => { const a = await r.fetch(); return r.fulfill({ json: { ...(await a.json()), perms, time_zone_set: known } }); });
  await page.route('**/api/settings', (r) => { if (r.request().method() === 'PUT') put.push(r.request().postDataJSON()); return r.fulfill({ json: {} }); });
  await page.goto('/alerts');
  await expect.poll(() => put.length).toBe(1);
  expect(put[0].timezone).toBeTruthy();
  known = true;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Alerts' }).first()).toBeVisible();
  known = false; perms = ['view'];
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Alerts' }).first()).toBeVisible();
  expect(put.length).toBe(1);
});
