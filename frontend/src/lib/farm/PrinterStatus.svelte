<script>
  // A printer's status label, with a menu that clears or fixes that status where it shows. p is a printer of GET /api/farm;
  // checks and reasons come with it. onchange loads the list again after a step.
  import { StatusMenu, printerMenu } from 'openprinthq-ui';
  import { api, fmtTime } from '$lib/api.js';
  import { toast } from '$lib/toast.svelte.js';
  import { can } from '$lib/session.svelte.js';
  import { farmPage } from '$lib/nav.svelte.js';
  import { printerState } from '$lib/farm/printerState.js';

  let { p, checks = [], reasons = null, capabilities = [], onchange = () => {} } = $props();
  const at = $derived(`/api/farm/printers/${encodeURIComponent(p.name)}`);
  const st = $derived(printerState(p));
  const check = $derived(checks.find((c) => c.printer === p.name));
  const allows = (c) => !p.commands || p.commands.includes(c);
  const alarmIds = $derived((p.alerts || []).map((a) => a.alarm_id).filter((x) => x != null));

  // A paused print: why, and the printer's own steps to go on (services/paused.py).
  let pause = $state(null);
  const alertIds = $derived(st.paused ? alarmIds.join(',') : null);
  $effect(() => {
    if (alertIds == null) { pause = null; return; }
    let gone = false;
    api.get(`${at}/paused`).then((d) => { if (!gone) pause = d.paused ? d : null; }).catch(() => {});
    return () => { gone = true; };
  });

  const step = (fn, said) => async () => { await fn(); toast(said); await onchange(); };
  const command = (c, said, confirm = false) => step(() => api.post(`${at}/command`, { command: c, args: null, confirm }), said);
  const act = $derived(!can('farm_control') ? {} : {
    clearPlate: command('set_ready', `${p.name}: plate is clear`),
    passCheck: check && step(() => api.post(`/api/plate-checks/${check.id}/pass`, { set_ready: true }), `${p.name}: print passed, plate is clear`),
    failCheck: check && ((reason) => step(() => api.post(`/api/plate-checks/${check.id}/fail`, { reason, set_ready: true }), `${p.name}: marked as failed, plate is clear`)()),
    resume: allows('pause') && command('resume', `${p.name} resumed`),
    again: allows('pause') && (pause?.steps || []).map((s) => ({ label: s.label, run: (clear) => step(() => api.post(`${at}/go-on`, { action: s.action === 'resume' ? null : s.action, error: s.error, clear }), `${p.name} goes on`)() })),
    pause: allows('pause') && command('pause', `${p.name} paused`),
    cancel: allows('cancel') && command('cancel', `Print on ${p.name} canceled`, true),
    clearAlerts: alarmIds.length && step(() => Promise.all(alarmIds.map((id) => api.post(`/api/farm/alarms/${id}/dismiss`))), `${p.name}: alerts cleared`),
    hideError: p.reported_code && step(() => api.post('/api/farm/hidden-errors', { code: p.reported_code, printer: p.name }), `Hidden on ${p.name}`),
    reconnect: step(() => api.post(`${at}/command`, { command: 'reconnect', args: null, confirm: false }), `${p.name} answers again`),
    backInService: capabilities.includes('out_of_service') && step(() => api.post(`${at}/service`, { down: false, reason: null }), `${p.name} is back in service`)
  });
  const menu = $derived(printerMenu({
    status: st.key, paused: st.paused, printing: !!p.busy && !st.paused, needsPlate: st.needsPlate, job: p.job, failed: !!p.last_result || p.state === 'failed', progress: p.busy ? p.progress : null,
    left: p.busy && p.eta_minutes != null ? fmtTime(p.eta_minutes * 60) : '', reason: p.out_of_service_reason, check, reasons, why: pause?.why,
    problems: (p.alerts || []).map((a) => ({ title: a.title, more: [a.detail, a.action].filter(Boolean).join(' '), code: a.code }))
  }, act));
</script>

<StatusMenu label={st.label} tone={st.tone} name={p.name} {menu} href={(p.id != null && farmPage(`/app/printers/${p.id}`)) || ''} />
