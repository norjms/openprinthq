// What the menu on a printer's status label says and offers, in one place for the hub and the farm.
//
// s: { status, paused, printing, job, failed, progress, left, problems: [{title, more, code}], reason, needsPlate, check, reasons }
//    status is clear, error, paused, printing, offline, service or ready; job is the print it is about; failed says
//    that print did not finish; reasons is {key: label} for a failed plate check; why is what paused the print
//    ([{title, more, code, cleared}]), also when its alert is off the list.
// act: the steps this person may take here, each a function. One that is missing is not offered: clearPlate,
//    passCheck, failCheck(reason), resume, pause, cancel, openQueue, clearAlerts, hideError, reconnect, backInService, controls
//    (shows the printer's other controls).
//    again is [{label, run(clear)}], the printer's own steps for the error that paused it, in place of resume; clear
//    takes its alerts off the list too. clearItself lets the printer clear one of these alerts without anybody
//    (the first problem whose clearsItself is false; true is one it clears already; stopsNothing is one that is
//    normally off the list, and shows only when it may be why the print stopped).
// Returns { title, lines, items } for StatusMenu, or null when there is nothing to say (a printer that is ready).

const sentence = (t) => (t ? String(t).trim().replace(/([^.!?])$/, '$1.') : '');

/** What clearing a paused printer's alerts asks: OrcaSlicer's error window goes on with the print, so this offers it too. */
export function clearAsk(act) {
  const steps = act.again?.length ? act.again : act.resume ? [{ label: 'Resume', run: act.resume }] : [];
  return { question: 'The print is paused. Should it go on too?',
    choices: [...steps.map((x, i) => ({ label: x.label, tone: i ? '' : 'primary', run: () => x.run(true) })), { label: 'Only clear it, stay paused', run: act.clearAlerts }] };
}

export function printerMenu(s, act = {}) {
  const lines = [], items = [];
  const offer = (fn, label, more = {}) => { if (fn) items.push({ label, run: fn, ...more }); };
  const problems = s.problems || [];
  const plate = (first) => {
    if (s.check && act.passCheck) {
      offer(act.passCheck, 'Print is good, plate is clear', first);
      if (act.failCheck && s.reasons) items.push({ label: 'Print failed', ask: { question: 'What went wrong?', choices: Object.entries(s.reasons).map(([k, label]) => ({ label, run: () => act.failCheck(k) })) } });
    } else offer(act.clearPlate, 'Plate is clear', first);
  };
  const stop = () => { if (act.cancel) items.push({ label: 'Cancel print', tone: 'danger', ask: { question: `Stop ${s.job || 'the print'}? It can't be continued.`, choices: [{ label: 'Stop the print', tone: 'danger', run: act.cancel }], back: 'Keep printing' } }); };
  const itself = (p) => (!p.clearsItself ? '' : p.stopsNothing ? "OpenPrintHQ clears this one by itself, but the print stands still and the printer gives no other reason." : 'OpenPrintHQ clears this one by itself at the start of a print.');
  const tell = (list) => { for (const p of list) lines.push({ title: p.title, text: [sentence(p.more), itself(p)].filter(Boolean).join(' '), code: p.code || '' }); };
  const main = { tone: 'primary' };
  // What else there is to do on a printer that shows an error. It comes after clearing that error, which is what the label says.
  let more = s.status === 'error' || s.status === 'paused';
  const rest = () => {
    if (!more) return;
    more = false;
    if (s.printing && !s.paused) { offer(act.pause, 'Pause'); stop(); }
    if (!s.needsPlate) return;
    lines.push({ text: 'Its plate needs clearing too. Take the last print off first: a waiting job can start as soon as the plate is marked clear.' });
    plate(items.length ? {} : main);
  };
  let title = '';

  if (s.status === 'service') {
    title = 'Out of service';
    lines.push({ text: [sentence(s.reason), 'It gets no new jobs.'].filter(Boolean).join(' ') });
    offer(act.backInService, 'Back in service', main);
  } else if (s.status === 'offline') {
    title = 'Not reachable';
    lines.push({ text: 'Check that the printer is switched on and connected to the network.' });
    offer(act.reconnect, 'Try again', main);
  } else if (s.status === 'clear') {
    title = 'The plate needs clearing';
    lines.push({ text: `${s.job || 'The last print'} ${s.failed ? 'did not finish' : 'is finished'}. Take it off the plate first. A job waiting for this printer can start as soon as the plate is marked clear.` });
    plate(main);
    tell(problems);
  } else if (s.status === 'error' || s.status === 'paused') {
    title = s.status === 'paused' ? 'Paused' : 'The printer reports an error';
    if (s.job && (s.paused || s.printing)) lines.push({ text: `${s.job}${s.progress != null ? `, ${Math.round(s.progress)}% done` : ''}.` });
    tell(problems);
    // Why it is paused stays here when its alert was cleared from the list.
    const gone = s.paused ? (s.why || []).filter((w) => !problems.some((p) => p.title === w.title)) : [];
    for (const w of gone) lines.push({ title: w.title, text: [sentence(w.more), w.cleared ? 'Its alert was cleared, but the print did not go on.' : ''].filter(Boolean).join(' '), code: w.code || '' });
    if (s.status === 'error' && !lines.length) lines.push({ text: "It doesn't say which one. Look at the printer's screen." });
    if (s.paused) {
      if (act.again?.length) act.again.forEach((x, i) => offer(() => x.run(false), x.label, i ? {} : main));
      else offer(act.resume, 'Resume', main);
      stop();
    }
  } else if (s.status === 'printing') {
    title = 'Printing';
    lines.push({ text: `${s.job || 'A print'}${s.progress != null ? `, ${Math.round(s.progress)}% done` : ''}${s.left ? `, ${s.left} left` : ''}.` });
    tell(problems);
    offer(act.pause, 'Pause');
    stop();
  } else {
    if (!problems.length) return null;
    title = 'Ready, with something to look at';
    tell(problems);
  }
  if (problems.length) {
    offer(act.openQueue, 'Open the print queue');
    const clear = problems.length > 1 ? 'Clear alerts' : 'Clear alert';
    if (act.clearAlerts && s.paused && (act.again?.length || act.resume)) items.push({ label: clear, ask: clearAsk(act) });
    else offer(act.clearAlerts, clear, items.length ? {} : main);
    rest();
    const easy = problems.find((p) => p.clearsItself === false);
    if (easy) offer(act.clearItself, problems.length > 1 ? `Always clear "${easy.title}" for me` : 'Always clear this alert for me');
    if (s.status === 'error' || s.status === 'paused') offer(act.hideError, 'Never show this error again on this printer');
  }
  rest();
  offer(act.controls, 'Show its controls');
  return { title, lines, items };
}
