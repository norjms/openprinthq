<script>
  // A printer's status label, with a menu that clears or fixes that status where it shows (#lib/printerState.js has the
  // state, #lib/printerErrors.js the words). onchange loads the printers again after a step; children is what to press in
  // place of the label.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '#lib/base.js';
  import { goto } from '$app/navigation';
  import { StatusMenu, printerMenu } from 'openprinthq-ui';
  import { api } from '#lib/api.js';
  import { can } from '#lib/rights.js';
  import { displayState, jobOf } from '#lib/printerState.js';
  import { clearAlarms, statusOf } from '#lib/printerErrors.js';
  import { answerCheck, clearPlate, plateCheckOf } from '#lib/plateChecks.js';
  import { againSteps, watchPaused } from '#lib/paused.svelte.js';

  let { id, name = '', live = null, alerts = [], label = '', link = true, onchange = () => {}, children } = $props();
  const plain = $derived(displayState(id, live));
  // Words in place of the label are about the printer's error, so its menu starts with that, also over a full plate.
  const status = $derived(children && alerts.length && live?.connected && !['paused', 'offline'].includes(plain.key) ? { key: 'error', label: 'Error', tone: 'bad' } : statusOf(plain, live, alerts));
  const key = $derived(status.key);
  const job = $derived(jobOf(live));
  const paused = $derived(/pause/i.test(live?.state || '')), printing = $derived(/run|print/i.test(live?.state || ''));

  const pause = watchPaused(() => ({ name, live, alerts }));
  const refreshed = async () => { await api.printerAction(id, 'refresh-status').catch(() => {}); await onchange(); };

  // The hub's plate check, when one waits for this plate.
  let plate = $state(null);
  const needsPlate = $derived(!!live?.awaiting_plate_clear);
  $effect(() => {
    if (!needsPlate || !name) { plate = null; return; }
    let gone = false;
    plateCheckOf(name).then((d) => { if (!gone) plate = d; });
    return () => { gone = true; };
  });

  // The alert this printer could clear by itself, and doesn't yet.
  const easy = $derived(alerts.find((a) => a.clearsItself === false));
  const step = (fn) => async () => { await fn(); if (live?.connected) await api.printerAction(id, 'refresh-status').catch(() => {}); await onchange(); };
  const act = $derived(!$can.control ? {} : {
    openQueue: alerts.some((a) => a.kind === 'print_not_started') && (() => goto(`${basePath}/app/queue`)),
    clearPlate: step(() => clearPlate(name, () => api.clearPlate(id))),
    passCheck: plate?.check && step(() => answerCheck(plate.check.id, {})),
    failCheck: plate?.check && ((reason) => step(() => answerCheck(plate.check.id, { reason }))()),
    resume: step(() => api.printerAction(id, 'print/resume')), again: againSteps(name, pause.info, refreshed), pause: step(() => api.printerAction(id, 'print/pause')), cancel: step(() => api.printerAction(id, 'print/stop')),
    clearAlerts: alerts.length && step(() => clearAlarms(api, id, alerts, alerts.some((a) => a.source === 'bambu'))),
    clearItself: easy && step(() => api.setAutoClear(id, { source: easy.source, code: easy.clearCode, on: true })),
    reconnect: step(async () => { if (!(await api.printerAction(id, 'connect'))?.connected) throw new Error(`${name || 'The printer'} still doesn't answer.`); })
  });
  const menu = $derived(key === 'checking' ? null : printerMenu({
    status: key, paused, printing, needsPlate, check: plate?.check, reasons: plate?.reasons, job: job.name, failed: /fail/i.test(live?.state || ''),
    progress: paused || printing ? job.progress : null, left: printing ? job.eta : '', problems: alerts, why: pause.info?.why
  }, act));
</script>

<StatusMenu label={key === 'error' && !children ? status.label : label || status.label} tone={status.tone} {name} {menu} href={link ? `${basePath}/app/printers/${id}` : ''} {children} />
