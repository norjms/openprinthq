<script>
  // A printer's status label, with a menu that clears or fixes that status where it shows ($lib/printerState.js has the
  // state, $lib/printerErrors.js the words). onchange loads the printers again after a step.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '$app/paths';
  import { StatusMenu, printerMenu } from 'openprinthq-ui';
  import { api } from '$lib/api';
  import { can } from '$lib/rights.js';
  import { displayState, jobOf } from '$lib/printerState.js';
  import { clearAlarms, errorOf } from '$lib/printerErrors.js';

  let { id, name = '', live = null, alerts = [], label = '', onchange = () => {} } = $props();
  const plain = $derived(displayState(id, live));
  const wrong = $derived(live?.connected ? errorOf(live.state, alerts) : null);
  const key = $derived(wrong && plain.key !== 'clear' ? 'error' : plain.key);
  const job = $derived(jobOf(live));
  const paused = $derived(/pause/i.test(live?.state || '')), printing = $derived(/run|print/i.test(live?.state || ''));

  const step = (fn) => async () => { await fn(); if (live?.connected) await api.printerAction(id, 'refresh-status').catch(() => {}); await onchange(); };
  const act = $derived(!$can.control ? {} : {
    clearPlate: step(() => api.clearPlate(id)),
    resume: step(() => api.printerAction(id, 'print/resume')), pause: step(() => api.printerAction(id, 'print/pause')), cancel: step(() => api.printerAction(id, 'print/stop')),
    clearAlerts: alerts.length && step(() => clearAlarms(api, id, alerts, alerts.some((a) => a.source === 'bambu'))),
    reconnect: step(async () => { if (!(await api.printerAction(id, 'connect'))?.connected) throw new Error(`${name || 'The printer'} still doesn't answer.`); })
  });
  const menu = $derived(key === 'checking' ? null : printerMenu({
    status: key, paused, printing, needsPlate: !!live?.awaiting_plate_clear, job: job.name, failed: /fail/i.test(live?.state || ''),
    progress: paused || printing ? job.progress : null, left: printing ? job.eta : '', problems: alerts
  }, act));
</script>

<StatusMenu label={key === 'error' ? 'Error' : label || plain.label} tone={key === 'error' ? 'bad' : plain.tone} {name} {menu} href="{basePath}/app/printers/{id}" />
