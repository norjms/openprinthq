<script>
  // A printer's status label, with a menu that clears or fixes that status where it shows (#lib/printerState.js has the
  // state, #lib/printerErrors.js the words). onchange loads the printers again after a step.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '#lib/base.js';
  import { goto } from '$app/navigation';
  import { StatusMenu, printerMenu } from 'openprinthq-ui';
  import { api } from '#lib/api.js';
  import { can } from '#lib/rights.js';
  import { displayState, jobOf } from '#lib/printerState.js';
  import { clearAlarms, statusOf } from '#lib/printerErrors.js';
  import { againSteps, watchPaused } from '#lib/paused.svelte.js';

  let { id, name = '', live = null, alerts = [], label = '', link = true, onchange = () => {} } = $props();
  const plain = $derived(displayState(id, live));
  const status = $derived(statusOf(plain, live, alerts));
  const key = $derived(status.key);
  const job = $derived(jobOf(live));
  const paused = $derived(/pause/i.test(live?.state || '')), printing = $derived(/run|print/i.test(live?.state || ''));

  const pause = watchPaused(() => ({ name, live, alerts }));
  const refreshed = async () => { await api.printerAction(id, 'refresh-status').catch(() => {}); await onchange(); };

  // The alert this printer could clear by itself, and doesn't yet.
  const easy = $derived(alerts.find((a) => a.clearsItself === false));
  const step = (fn) => async () => { await fn(); if (live?.connected) await api.printerAction(id, 'refresh-status').catch(() => {}); await onchange(); };
  const act = $derived(!$can.control ? {} : {
    openQueue: alerts.some((a) => a.kind === 'print_not_started') && (() => goto(`${basePath}/app/queue`)),
    clearPlate: step(() => api.clearPlate(id)),
    resume: step(() => api.printerAction(id, 'print/resume')), again: againSteps(name, pause.info, refreshed), pause: step(() => api.printerAction(id, 'print/pause')), cancel: step(() => api.printerAction(id, 'print/stop')),
    clearAlerts: alerts.length && step(() => clearAlarms(api, id, alerts, alerts.some((a) => a.source === 'bambu'))),
    clearItself: easy && step(() => api.setAutoClear(id, { source: easy.source, code: easy.clearCode, on: true })),
    reconnect: step(async () => { if (!(await api.printerAction(id, 'connect'))?.connected) throw new Error(`${name || 'The printer'} still doesn't answer.`); })
  });
  const menu = $derived(key === 'checking' ? null : printerMenu({
    status: key, paused, printing, needsPlate: !!live?.awaiting_plate_clear, job: job.name, failed: /fail/i.test(live?.state || ''),
    progress: paused || printing ? job.progress : null, left: printing ? job.eta : '', problems: alerts, why: pause.info?.why
  }, act));
</script>

<StatusMenu label={key === 'error' ? status.label : label || status.label} tone={status.tone} {name} {menu} href={link ? `${basePath}/app/printers/${id}` : ''} />
