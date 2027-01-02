// A plate that needs clearing, an alert and an alarm are cleared with a click wherever the hub shows them (OPHQ-383).
// The hub's answers are stood in for.
import { test, expect } from '@playwright/test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const NOW = new Date().toISOString();
const CLOG = { title: 'The nozzle may be clogged', detail: null, action: 'Check the nozzle', code: '0300-1A00', alarm_id: 380, severity: 'serious' };
const base = { model: 'H2D', online: true, busy: false, ready: true, state: 'idle', out_of_service: false, error: null, reported_code: null, alerts: [], mx_due: [], last_result: null };
const shot = async (page, name) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/clear-${name}-${page.viewportSize().width}.png` }); };

/** A farm with a full plate (Maple), an error on a printer whose plate is full too (Birch) and an idle printer (Aspen). */
async function farm(page, { perms, checks = [], passed = { ok: true, ready_set: true } } = {}) {
  const printers = [{ ...base, name: 'Maple', ready: false, state: 'finish', job: 'Gear housing' },
    { ...base, name: 'Birch', ready: false, state: 'finish', job: 'Bracket', error: CLOG.title, reported_code: CLOG.code, alerts: [CLOG] }, { ...base, name: 'Aspen' }];
  const by = (n) => printers.find((p) => p.name === n), sent = [];
  let alarms = [{ id: 380, printer_name: 'Birch', active: true, title: CLOG.title, action: CLOG.action, severity: 'serious', state: 'active', count: 1, first_seen: NOW, last_seen: NOW, error_code: CLOG.code }];
  let alerts = [{ id: 12, kind: 'waiting_ready', title: 'Maple: 2 jobs waiting', message: "Gear housing and 1 more can't start on Maple: its plate needs clearing.", state: 'open', urgent: false, count: 1,
    created_at: NOW, updated_at: NOW, fixable: 'ready', subject: { printer: 'Maple' }, link: '/farm/printers/Maple/ready', context: { kind: 'ready', printer: 'Maple', check: null, waiting: [] } }];
  await page.route('**/api/farm', (r) => r.fulfill({ json: { printers, checks, reasons: { spaghetti: 'Spaghetti or came loose' }, capabilities: ['alarms', 'out_of_service'], queue: [], timeline: [], plates: [], history: [], maintenance: [] } }));
  await page.route('**/api/farm/cameras', (r) => r.fulfill({ json: { cameras: { Maple: 'on', Birch: 'on', Aspen: 'on' } } }));
  await page.route('**/api/farm/hidden-errors', (r) => r.fulfill({ json: { hidden: [] } }));
  await page.route('**/api/farm/alarms*', (r) => r.fulfill({ json: { alarms } }));
  await page.route('**/api/mobile/v1/printers/*/snapshot*', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('**/api/farm/printers/*/command', (r) => {
    const name = r.request().url().split('/').at(-2), c = r.request().postDataJSON().command; sent.push(`${name} ${c}`);
    if (c === 'set_ready') { by(name).ready = true; alerts = alerts.filter((a) => a.subject.printer !== name); }
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/farm/alarms/380/dismiss', (r) => { sent.push('dismiss 380'); alarms = []; Object.assign(by('Birch'), { error: null, reported_code: null, alerts: [] }); return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/plate-checks/7/pass', (r) => { sent.push('pass 7'); if (passed.ready_set) by('Maple').ready = true; checks.length = 0; return r.fulfill({ json: passed }); });
  await page.route('**/api/alerts?*', (r) => r.fulfill({ json: { alerts: r.request().url().includes('closed') ? [] : alerts, open: alerts.length, urgent: 0 } }));
  await page.route('**/api/alerts/12', (r) => r.fulfill({ json: alerts[0] || { id: 12, state: 'resolved', title: 'Maple: 2 jobs waiting' } }));
  await page.route('**/api/alerts/12/fixed', (r) => { sent.push('alert fixed'); return r.fulfill({ json: { id: 12, state: 'fixed' } }); });
  await page.route('**/api/stats*', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), alerts_open: alerts.length } }));
  if (perms) await page.route('**/api/me', async (r) => { const me = await (await r.fetch()).json(); return r.fulfill({ json: { ...me, perms } }); });
  return { sent, by };
}
const menuOf = (page) => page.locator('.ah-status-menu:popover-open');
const label = (where, n) => where.getByRole('button', { name: new RegExp(`^${n}: `) }).first();

for (const view of ['printers', 'cameras', 'timeline']) {
  test(`Farm, ${view}: the words of a full plate clear it`, async ({ page }) => {
    const { sent } = await farm(page);
    await page.goto(`/farm?view=${view}`);
    const main = page.getByRole('main');
    await label(main, 'Maple').click();
    const menu = menuOf(page);
    await expect(menu).toContainText('Gear housing is finished. Take it off the plate first.');
    await expect(menu).toBeInViewport({ ratio: 1 });
    await shot(page, `farm-${view}`);
    await menu.getByRole('button', { name: 'Plate is clear' }).click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => sent).toEqual(['Maple set_ready']);
  });
}

test('the line under a camera over the whole window clears it too', async ({ page }) => {
  const { sent } = await farm(page);
  await page.goto('/farm?view=cameras');
  await page.getByRole('button', { name: 'Open the camera on Maple full screen' }).click();
  await label(page.getByRole('dialog', { name: 'Camera on Maple' }), 'Maple').click();
  await shot(page, 'camera-full');
  await menuOf(page).getByRole('button', { name: 'Plate is clear' }).click();
  await expect.poll(() => sent).toEqual(['Maple set_ready']);
});

test('an error is cleared first; its full plate comes second', async ({ page }) => {
  const { sent } = await farm(page);
  await page.goto('/farm?view=printers');
  await label(page.getByRole('main'), 'Birch').click();
  const menu = menuOf(page);
  await expect(menu).toContainText(CLOG.title);
  const names = await menu.getByRole('button').allInnerTexts();
  expect(names.slice(0, 2).map((t) => t.trim())).toEqual(['Clear alert', 'Plate is clear']);
  await expect(menu.getByRole('button', { name: 'Clear alert' })).toHaveClass(/primary/);
  await expect(menu.getByRole('button', { name: 'Plate is clear' })).not.toHaveClass(/primary/);
  await shot(page, 'error');
  await menu.getByRole('button', { name: 'Clear alert' }).click();
  await expect.poll(() => sent).toEqual(['dismiss 380']);
});

test('an alarm is cleared from its own label', async ({ page }) => {
  const { sent } = await farm(page);
  await page.goto('/farm?view=alarms');
  await label(page.getByRole('main').getByRole('table'), 'Birch').click();
  await shot(page, 'alarms');
  await menuOf(page).getByRole('button', { name: 'Clear alert' }).click();
  await expect.poll(() => sent).toEqual(['dismiss 380']);
});

test('with a plate check open the click answers it, and says when the printer starts again', async ({ page }) => {
  const { sent } = await farm(page, { checks: [{ id: 7, printer: 'Maple', job_name: 'Gear housing', state: 'waiting' }], passed: { ok: true, ready_set: false, ready_due: NOW } });
  await page.goto('/farm?view=printers');
  await label(page.getByRole('main'), 'Maple').click();
  await menuOf(page).getByRole('button', { name: 'Print is good, plate is clear' }).click();
  await expect(page.getByText("so that the printers don't all heat up together")).toBeVisible();
  expect(sent).toEqual(['pass 7']);
});

test('an alert is cleared from the bell and from the list of alerts', async ({ page }) => {
  const { sent } = await farm(page);
  await page.goto('/alerts');
  await page.getByTestId('alert-list').getByRole('button', { name: /^Maple: 2 jobs waiting: Open/ }).click();
  await expect(menuOf(page)).toContainText('Take the last print off the plate first.');
  await shot(page, 'alerts');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /alert|notification/i }).first().click();
  await page.locator('.ah-menu').getByRole('button', { name: /^Maple: 2 jobs waiting: Open/ }).click();
  await expect(menuOf(page).getByRole('button', { name: 'Plate is clear' })).toBeVisible();
  await expect(menuOf(page)).toBeInViewport({ ratio: 1 });
  await shot(page, 'bell');
  await menuOf(page).getByRole('button', { name: 'Plate is clear' }).click();
  await expect.poll(() => sent).toEqual(['Maple set_ready', 'alert fixed']);
});

test('someone who may not clear reads the words and gets no button for it', async ({ page }) => {
  await farm(page, { perms: ['view'] });
  await page.goto('/farm?view=printers');
  const main = page.getByRole('main');
  await expect(main.getByText('Needs the plate cleared').first()).toBeVisible();
  const words = label(main, 'Maple');
  if (await words.count()) { await words.click(); await expect(menuOf(page).getByRole('button', { name: /clear/i })).toHaveCount(0); }
  await expect(main.getByRole('button', { name: 'Clear plate' })).toHaveCount(0);
});
