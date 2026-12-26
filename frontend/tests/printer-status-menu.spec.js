// The Printers card on the Models page: a printer's status label opens a menu that clears or fixes that status right
// there. The hub's answers are stood in for.
import { test, expect } from '@playwright/test';

const base = { model: 'H2C', online: true, busy: false, ready: false, state: 'finish', out_of_service: false, error: null, reported_code: null, alerts: [], mx_due: [], last_result: null };
const FEED = { title: 'AMS C slot 1 feed resistance is too high', detail: null, action: 'Reduce the feed resistance', code: '0702-2000-0002-0025', alarm_id: 380, severity: 'serious' };

test('statuses are cleared where they show', async ({ page }, info) => {
  const printers = [
    { ...base, id: 10, name: 'H2C', job: 'Raizer_BL' },
    { ...base, id: 1, name: 'H2D', busy: true, state: 'running', job: 'Blast gate', progress: 76, eta_minutes: 59 },
    { ...base, id: 8, name: 'H3C', job: 'Gift box', error: FEED.title, reported_code: FEED.code, alerts: [FEED] },
    { ...base, id: 3, name: 'MK4S', online: false },
    { ...base, id: 11, name: 'P3C', out_of_service: true, out_of_service_reason: 'New nozzle' },
    { ...base, id: 9, name: 'U1', ready: true, job: 'An old job' }
  ];
  const by = (n) => printers.find((p) => p.name === n), sent = [];
  await page.route('**/api/farm', (r) => r.fulfill({ json: { printers, checks: [], reasons: {}, capabilities: ['alarms', 'out_of_service'], queue: [] } }));
  await page.route('**/api/farm/printers/*/command', (r) => {
    const name = r.request().url().split('/').at(-2), c = r.request().postDataJSON(); sent.push(`${name} ${c.command}`);
    if (c.command === 'reconnect') return r.fulfill({ status: 502, json: { detail: "MK4S still doesn't answer" } });
    if (c.command === 'set_ready') by(name).ready = true;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/farm/printers/P3C/service', (r) => { sent.push('P3C back'); Object.assign(by('P3C'), { out_of_service: false, ready: true }); return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/farm/alarms/380/dismiss', (r) => { sent.push('dismiss 380'); Object.assign(by('H3C'), { error: null, alerts: [] }); return r.fulfill({ json: { ok: true } }); });
  await page.goto('/');
  const chip = (n) => page.getByRole('button', { name: new RegExp(`^${n}: `) });
  const menu = page.locator('.ah-status-menu:popover-open');

  await chip('H2C').click();
  await expect(menu).toContainText('Raizer_BL is finished. Take it off the plate first.');
  await expect(menu).toBeInViewport({ ratio: 1 });
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/printer-status-menu-${info.project.name}.png` });
  await menu.getByRole('button', { name: 'Plate is clear' }).click();
  await expect(menu).toHaveCount(0);
  await expect(chip('H2C')).toHaveCount(0);                       // ready: a plain label, nothing to clear
  await expect(page.getByText('Ready for the next job')).toHaveCount(2);

  await chip('H3C').click();
  await expect(menu).toContainText(FEED.title);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/printer-status-menu-error-${info.project.name}.png` });
  await menu.getByRole('button', { name: 'Clear alert' }).click();
  await expect(chip('H3C')).toHaveAccessibleName('H3C: Needs the plate cleared');

  await chip('MK4S').click();
  await menu.getByRole('button', { name: 'Try again' }).click();
  await expect(menu.getByRole('alert')).toContainText("still doesn't answer");
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await chip('P3C').click();
  await expect(menu).toContainText('New nozzle. It gets no new jobs.');
  await menu.getByRole('button', { name: 'Back in service' }).click();
  await expect(chip('P3C')).toHaveCount(0);

  // A paused print: clearing its error asks whether to go on, with the printer's own step for it.
  Object.assign(by('H2D'), { state: 'pause', error: FEED.title, alerts: [FEED] });
  await page.route('**/api/farm/printers/H2D/paused', (r) => r.fulfill({ json: { paused: true, why: [{ title: FEED.title, more: FEED.action, code: FEED.code, cleared: false }],
    steps: [{ action: 'CONTINUE', error: '07028028', label: 'Try again and go on' }] } }));
  await page.route('**/api/farm/printers/H2D/go-on', (r) => { const b = r.request().postDataJSON(); sent.push(`H2D ${b.action} ${b.error} ${b.clear}`);
    Object.assign(by('H2D'), { state: 'running', error: null, alerts: [] }); return r.fulfill({ json: { ok: true } }); });
  await page.reload();
  await chip('H2D').click();
  await expect(menu.getByRole('button', { name: 'Try again and go on' })).toBeVisible();
  await menu.getByRole('button', { name: 'Clear alert' }).click();
  await expect(menu).toContainText('Should it go on too?');
  await expect(menu.getByRole('button', { name: 'Only clear it, stay paused' })).toBeVisible();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/printer-status-menu-paused-${info.project.name}.png` });
  await menu.getByRole('button', { name: 'Try again and go on' }).click();
  await expect(menu).toHaveCount(0);

  await chip('H2D').click();
  await menu.getByRole('button', { name: 'Cancel print' }).click();
  await expect(menu).toContainText('Stop Blast gate?');
  await menu.getByRole('button', { name: 'Keep printing' }).click();
  expect(sent).toEqual(['H2C set_ready', 'dismiss 380', 'MK4S reconnect', 'P3C back', 'H2D CONTINUE 07028028 true']);
});
