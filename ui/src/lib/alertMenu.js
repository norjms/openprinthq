// What the menu on an alert's status label says and offers, in one place for the hub and the farm. An alert is fixed or
// closed right where it shows; what needs a picture or an answer first opens the alert's own page.
//
// a: an alert of GET /api/alerts/{id}, with its context. may: { control, close }: whether this person may act on the
//    printers, and may close alerts. act: { clearPlate(check), way(id), dismiss() }, each a function that does it.
// Returns { title, lines, items } for StatusMenu.

// These stand for something that is still so at the printer or on the shelf: closing the alert doesn't change it.
const STAYS = {
  door_open: 'It closes by itself when the door is shut or the print ends.',
  spool_missing: 'It closes by itself when a spool is set for that slot.',
  filament_low: 'Dismiss closes it this time. Dismiss for good: never again for this roll.',
  filament_short: 'Load a spool with enough on it. Dismissing it only takes it off this list.',
  sensor_alert: 'The hub can\'t clear this: the sensor has to read within its limit again.',
  printer_offline: 'Check that the printer is switched on and connected to the network.'
};

export function alertMenu(a, may = {}, act = {}) {
  const ctx = a.context || {}, page = `/alerts/${a.id}`, lines = [], items = [];
  if (a.message && a.message !== a.title) lines.push({ text: a.message });
  if (a.state && a.state !== 'open') return { title: a.title, lines: [...lines, { text: 'This alert is closed.' }], items };
  const add = (x) => items.push({ ...x, tone: x.tone || (items.length ? undefined : 'primary') });
  let more = false;
  if (ctx.kind === 'ready') {
    more = !!may.control;
    if (more) {
      lines.push({ text: 'Take the last print off the plate first. The next job can start as soon as the plate is marked clear.' });
      add({ label: ctx.check ? 'Print is good, plate is clear' : 'Plate is clear', run: () => act.clearPlate(ctx.check || null) });
    }
  } else if (ctx.kind === 'filament') more = !!may.close;
  else if (ctx.kind === 'guided') {
    if (ctx.note) lines.push({ text: ctx.note });
    for (const p of ctx.paths || []) {
      if (!(p.allowed ?? may.control)) continue;       // the hub says who may take each way; a hub before that, the printers' right
      if (a.kind === 'filament_low' && p.open?.web) { add({ label: p.button, href: p.open.web }); continue; }
      if (p.off || p.open || p.fields?.length) { more ||= !p.off; continue; }
      const run = () => act.way(p.id);
      add(p.confirm ? { label: p.button, tone: p.id === 'stop' ? 'danger' : undefined, ask: { question: p.confirm, choices: [{ label: p.button, tone: p.id === 'stop' ? 'danger' : 'primary', run }] } }
        : { label: p.button, run });
    }
  }
  if (STAYS[a.kind]) lines.push({ text: STAYS[a.kind] });
  if (more) add({ label: items.length ? 'Other ways to fix it' : 'Fix it', href: page });
  else if (ctx.kind !== 'guided' && a.link) add({ label: 'Go to it', href: a.link });
  if (may.close) add({ label: 'Dismiss', run: act.dismiss, tone: 'secondary' });
  return { title: a.title, lines, items };
}
