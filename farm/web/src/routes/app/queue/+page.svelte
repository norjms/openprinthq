<script>
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import PrinterStatus from '#lib/components/PrinterStatus.svelte';
  import { clearPlate } from '#lib/plateChecks.js';
  import { statusText } from '#lib/statusText.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import { can } from '#lib/rights.js';
  import { loadHubNav } from '#lib/hubnav.js';
  import QueueProjectDialog from '#lib/components/QueueProjectDialog.svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PlateQuestion from '#lib/components/PlateQuestion.svelte';
  import JobObjectsDialog from '#lib/components/JobObjectsDialog.svelte';
  import QueueRulesDialog from '#lib/components/QueueRulesDialog.svelte';
  import RequeueDialog from '#lib/components/RequeueDialog.svelte';
  import { canRequeue, checkBody, copyToPrint, duplicateBody, failure, notClear, requeueBody, stopsNow, wasPrinted } from '#lib/requeue.js';
  import QueueEditDialog from '#lib/components/QueueEditDialog.svelte';
  import OtherFileDialog from '#lib/components/OtherFileDialog.svelte';
  import { alternateFor, chosenText, filamentNames, fmtWeight, heldText, isActive, isOver, isPending, madeFor, nextOrder, placeJob, priorityText, queueOrder, readOrder, shareOut, sortRows, waitingText } from '#lib/queueTable.js';
  import { savedOrder, saveOrder } from '#lib/tableOrder.js';
  import { queueCount } from '#lib/stores/queueCount.js';

  let loading = $state(true);
  let error = $state(null);
  let items = $state([]);
  let printers = $state([]);
  let busyId = $state(null);      // queue item id with an action in flight
  let confirmDel = $state(null);  // id pending delete confirmation
  let stopping = $state(null);    // id of the print that is about to be stopped, asked first
  let clearing = $state(false);   // Clear finished, asked first
  let toast = $state(null);
  let toastTimer = null;
  let filterPrinter = $state('all');   // 'all' | 'unassigned' | printer id
  // Filament matching. Mapping a job's filament is a hub page, so the link shows
  // only when the farm runs inside OpenPrintHQ.
  let fromHub = $state(false);
  let matchLevel = $state(null);
  let levelSaving = $state(false);
  const LEVELS = [
    ['exact', 'Exact color'],
    ['close', 'Close color'],
    ['family', 'Same color family'],
    ['any', 'Any color']
  ];
  onMount(() => {
    loadHubNav().then((n) => (fromHub = !!n?.fromHub)).catch(() => {}).then(async () => { order = readOrder(await savedOrder('queue', fromHub)); });
    api.filamentMatchSettings().then((s) => (matchLevel = s?.level || 'close')).catch(() => {});
  });
  async function saveLevel(level) {
    const before = matchLevel;
    matchLevel = level; levelSaving = true;
    try { await api.setFilamentMatchSettings({ level }); showToast('ok', 'Filament matching updated.'); }
    catch (e) { matchLevel = before; showToast('err', e.message || 'Could not save.'); }
    finally { levelSaving = false; }
  }
  function unmatchedOf(q) {
    let u = q.filament_unmatched;
    if (typeof u === 'string') { try { u = JSON.parse(u); } catch { u = null; } }
    if (!u || !Array.isArray(u.printers) || u.printers.length === 0) return null;
    return u.printers.map((p) => p.printer_name || ('Printer ' + p.printer_id)).join(', ');
  }
  // Deep-link: /app/queue?printer=<id> pre-selects that printer's queue (used by
  // the per-printer "queue" quick action on the printers list).
  onMount(() => {
    try {
      const pid = new URLSearchParams(location.search).get('printer');
      if (pid) filterPrinter = pid;
      const proj = new URLSearchParams(location.search).get('project');
      if (proj && $can.queue) queueProject = { projectId: proj };
    } catch { /* */ }
  });

  // ---- projects: held jobs (sent from OrcaSlicer with Send, or queued held), and queueing a project ----
  let queueProject = $state(null);       // { projectId } while the dialog is open
  let projectNames = $state({});         // project id -> name
  let releasing = $state({});            // job id -> { item, first, reasons: [..], plate, filament } while asking before release
  const heldItems = $derived(items.filter((q) => q.held && isPending(q.status)));
  const heldGroups = $derived.by(() => {
    const by = new Map();
    for (const q of heldItems) {
      const k = q.projectId ?? 0;
      if (!by.has(k)) by.set(k, { id: k, name: k ? (projectNames[k] || 'Project ' + k) : 'No project', items: [] });
      by.get(k).items.push(q);
    }
    return [...by.values()].sort((a, b) => (a.id === 0) - (b.id === 0) || a.name.localeCompare(b.name));
  });
  async function loadProjectNames() {
    try {
      const list = await api.projects();
      const arr = Array.isArray(list) ? list : (list?.projects || list?.items || []);
      projectNames = Object.fromEntries(arr.map((p) => [p.id, p.name]));
    } catch { /* names are a nicety */ }
  }
  // What stops a job now, other than waiting its turn: offline, out of service, filament, nozzle, plate, model.
  const WAITING = /^(busy|plate not cleared)$/i;
  const releaseNow = (q) => release(q);
  // Print on a job that waits already: it goes first, ahead of the others, and starts as soon as a printer can take it.
  const printNow = (q) => release(q, true);
  async function putFirst(q) {
    const waiting = items.filter((x) => isPending(x.status)), first = waiting[0];
    if (!first || first.id === q.id) return;
    const { items: order, priority } = placeJob(waiting, q.id, first.id);
    if (priority != null) await api.queueUpdate(q.id, { priority });
    await api.queueReorder(order);
  }
  // What is asked before a job is let go: { list: its printers now, ask: the question or null }.
  async function beforeRelease(q, first = false) {
    const pre = await api.queuePreflight(q.id).catch(() => null);
    const list = pre?.printers || [];
    const ready = list.some((p) => (p.reasons || []).every((r) => WAITING.test(r)));
    // Without the wait for a cleared plate the farm starts it on what is still there, so that is asked first.
    const full = list.filter((p) => (p.reasons || []).some((r) => /^plate not cleared$/i.test(r)));
    const onTop = full.length && !list.some((p) => !(p.reasons || []).length) && !(await plateRule())
      ? full.map((p) => `The plate of ${p.name} isn't marked as cleared. The print would start on top of what is still there.`) : [];
    if (list.length && !ready) return { list, ask: { item: q, first, reasons: [...list.map((p) => `${p.name}: ${(p.reasons || []).filter((r) => !WAITING.test(r)).join(', ')}`), ...onTop] } };
    return { list, ask: onTop.length ? { item: q, first, plate: true, reasons: onTop } : null };
  }
  async function release(q, first = false) {
    busyId = q.id;
    try {
      const { list, ask } = await beforeRelease(q, first);
      if (ask) releasing[q.id] = ask;
      else await doRelease(q, false, first, list);
    } finally { busyId = null; }
  }
  function filamentText(d) {
    if (d?.code === 'insufficient_filament') return 'The filament loaded is not enough for this job.';
    if (d?.code === 'unmatched_filament') {
      const m = (d.missing || []).map((x) => (typeof x === 'string' ? x : [x.type || x.filament_type, x.color_name || x.color].filter(Boolean).join(' '))).filter(Boolean);
      return 'The printer has no filament loaded for ' + (m.join(', ') || 'this job') + '.';
    }
    return null;
  }
  const intoView = (el) => el.scrollIntoView({ block: 'nearest' });
  // When it starts, from the check of its printers: a free one takes it at the farm's next look, a few seconds later.
  function startsWhen(list) {
    const free = list.find((p) => !(p.reasons || []).length);
    if (free) return `It starts on ${free.name} in a moment.`;
    const waits = list.filter((p) => (p.reasons || []).every((r) => WAITING.test(r)));
    if (waits.length !== 1) return 'It starts when a printer is ready for it.';
    return waits[0].reasons.some((r) => /plate/i.test(r)) ? `It starts when the plate of ${waits[0].name} is marked as cleared.` : `It starts when ${waits[0].name} has finished its print.`;
  }
  async function doRelease(q, skipFilament, first = false, list = []) {
    busyId = q.id;
    try {
      await api.queueRelease(q.id, skipFilament);
      if (first) await putFirst(q);
      delete releasing[q.id];
      showToast('ok', `${first ? 'It is first in the queue now.' : 'Released.'} ${startsWhen(list)}`);
      await load(true);
    } catch (e) {
      const text = e.status === 409 ? filamentText(e.detail?.detail) : null;
      if (text) releasing[q.id] = { item: q, first, reasons: [text], filament: true };
      else { delete releasing[q.id]; showToast('err', e.message || 'could not release it'); }
    } finally { busyId = null; }
  }
  // Each job is looked at as Release does. One that has to be asked about stays held, with the question under it.
  async function releaseGroup(g) {
    const jobs = [...g.items], failed = [];
    let gone = 0, asked = 0;
    for (const q of jobs) {
      busyId = q.id;
      const { ask } = await beforeRelease(q);
      if (ask) { releasing[q.id] = ask; asked++; continue; }
      try { await api.queueRelease(q.id, false); delete releasing[q.id]; gone++; }
      catch (e) {
        const text = e.status === 409 ? filamentText(e.detail?.detail) : null;
        if (text) { releasing[q.id] = { item: q, first: false, reasons: [text], filament: true }; asked++; }
        else failed.push(`${q.name}: ${e.message || 'not released'}`);
      }
    }
    busyId = null;
    const said = gone === jobs.length ? `Released all ${gone}. Each starts when its printer is ready.`
      : [gone ? `Released ${gone} of ${jobs.length}.` : 'None was released.', asked && `${asked === 1 ? 'One stays' : `${asked} stay`} held. The reason is under ${asked === 1 ? 'it' : 'each'}.`, ...failed].filter(Boolean).join(' ');
    showToast(gone === jobs.length ? 'ok' : 'err', said);
    await load(true);
  }
  async function queuedProject(n) {
    queueProject = null;
    showToast('ok', `Queued ${n} plate${n === 1 ? '' : 's'}.`);
    await load();
  }

  // ---- active temperature-staggered batch ----
  let batch = $state(null);
  let batchActing = $state(false);
  let batchTimer = null;
  async function loadBatch() {
    try {
      const b = await api.batchActive();
      batch = b && b.status === 'running' ? b : null;
    } catch { batch = null; }
  }
  async function advanceBatch() {
    if (!batch) return;
    batchActing = true;
    try { await api.batchAdvance(batch.id); await loadBatch(); showToast('ok', 'Started the next printer.'); }
    catch (e) { showToast('err', e.message || 'could not advance'); }
    finally { batchActing = false; }
  }
  async function cancelBatch() {
    if (!batch) return;
    batchActing = true;
    try { await api.batchCancel(batch.id); await loadBatch(); await load(); showToast('ok', 'Batch canceled, held jobs removed.'); }
    catch (e) { showToast('err', e.message || 'could not cancel'); }
    finally { batchActing = false; }
  }
  function stepState(s) {
    if (!s.released) return { key: 'waiting', label: 'waiting' };
    if (s.timedOut) return { key: 'timeout', label: 'released (timed out)' };
    if (s.reachedTemp) return { key: 'ready', label: 'at temp · printing' };
    return { key: 'preheating', label: 'preheating' };
  }
  const batchNextIdx = $derived(batch ? (batch.steps || []).findIndex((s) => !s.released) : -1);

  const filtered = $derived(filterPrinter !== 'all');
  const liveItems = $derived(items.filter((q) => !(q.held && isPending(q.status))));
  const shownItems = $derived(
    filterPrinter === 'all' ? liveItems
      : filterPrinter === 'unassigned' ? liveItems.filter((q) => q.printerId == null)
        : liveItems.filter((q) => String(q.printerId) === String(filterPrinter))
  );

  // ---- sorting: a click on a column, Shift for a second one. Kept for the person. ----
  let order = $state([]);
  const rows = $derived(sortRows(shownItems.filter((q) => !isOver(q.status)), order));
  const overRows = $derived(sortRows(shownItems.filter((q) => isOver(q.status)), order));
  const waitingRows = $derived(rows.filter((q) => isPending(q.status)));
  const inOrder = $derived(!filtered && !order.length);     // the rows are the queue's own order, so they can be moved
  function sortBy(ev, by) {
    order = by ? nextOrder(order, by, ev.shiftKey) : [];
    saveOrder('queue', order, fromHub);
  }
  const sorted = (by) => order.find((o) => o.by === by);
  const COLUMNS = [['job', 'Job'], ['printer', 'Printer'], ['status', 'Status'], ['time', 'Time', 'num'], ['weight', 'Weight', 'num']];

  // ---- a job's menu, editing and copying it ----
  let menu = $state(null);         // { id, top, right }
  let editing = $state(null);      // the row being edited
  let otherFile = $state(null);    // { q, p }: the row moved to a printer its file isn't for
  function openMenu(ev, q) {
    const b = ev.currentTarget.getBoundingClientRect();
    menu = menu?.id === q.id ? null : { id: q.id, right: innerWidth - b.right, ...(b.bottom > innerHeight - 260 ? { bottom: innerHeight - b.top + 4 } : { top: b.bottom + 4 }) };
  }
  async function saveEdit(changes, printerId, release) {
    const q = editing;
    if (Object.keys(changes).length) await api.queueUpdate(q.id, changes);
    let stays = false;
    if (printerId !== undefined) stays = !(await moveTo(q, printerId, true));
    editing = null;
    await load(true);
    if (stays) return;                       // the file for that printer is asked for first
    if (release) await releaseNow(items.find((x) => x.id === q.id) || q);
    else showToast('ok', 'Saved.');
  }
  const duplicate = (q) => act(q.id, () => api.queueAdd(duplicateBody(q.raw)), q.held ? 'Copied. The copy is held too.' : 'Copied. The copy is last in the queue.');

  // ---- another printer: by the list, or by dragging the job onto it. A printer of another model gets its own file. ----
  async function moveTo(q, printerId, quiet = false) {
    const p = printers.find((x) => x.id === printerId);
    if (printerId != null && p && q.raw.library_file_id && !(p.model && madeFor(q.raw, p.model))) {
      const rows = (await api.queueCheck({ ...checkBody(q.raw), printer_id: printerId }).catch(() => null))?.printers;
      if ((rows?.[0]?.reasons || []).some((x) => /^file sliced for/i.test(x))) {
        const other = alternateFor(await api.fileGroup(q.raw.library_file_id), p.model);
        if (!other) { otherFile = { q, p }; return false; }
        await api.queueUpdate(q.id, { printer_id: printerId, library_file_id: other.library_file_id });
        showToast('ok', `Moved to ${p.name}, with its file for the ${p.model}.`);
        return true;
      }
    }
    await api.queueUpdate(q.id, { printer_id: printerId });
    if (!quiet) showToast('ok', printerId ? `Moved to ${p?.name || 'the printer'}.` : 'It goes to any printer it was sliced for now.');
    return true;
  }
  async function pickedFile(fileId) {
    const { q, p } = otherFile, mine = q.raw.library_file_id;
    await api.queueUpdate(q.id, { printer_id: p.id, library_file_id: fileId });
    otherFile = null;
    showToast('ok', `Moved to ${p.name}, with its file for the ${p.model}.`);
    // Kept together for the next time. One of them may be in a group with others already; then it stays as it is.
    try { const g = await api.fileGroup(mine); await (g ? api.fileGroupAdd(g.id, fileId) : api.fileGroupCreate([mine, fileId])); } catch { /* the job has moved all the same */ }
    await load(true);
  }
  let dragging = $state(null), over = $state(null);      // over: 'p' + printer id, or the row it is dropped on
  function dragStart(ev, q) {
    if (!isPending(q.status) || !$can.queue) { ev.preventDefault(); return; }
    ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', q.name);
    setTimeout(() => (dragging = q));        // after the picture of the row is taken
  }
  async function drop(ev, target) {
    ev.preventDefault();
    const q = dragging; dragging = over = null;
    if (!q) return;
    if (target.printer !== undefined) {
      if (target.printer !== q.printerId) { busyId = q.id; try { await moveTo(q, target.printer); await load(true); } catch (e) { showToast('err', e.message || 'It could not be moved.'); } finally { busyId = null; } }
    } else if (inOrder && target.row.id !== q.id) {
      await place(q, target.row);
    }
  }

  // ---- several jobs under one name ----
  let picked = $state([]);
  let naming = $state(null);       // { id: group to rename or null, name }
  const pickedNow = $derived(picked.filter((id) => items.some((q) => q.id === id && isPending(q.status))));
  const pick = (id) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  async function nameGroup(ev) {
    ev.preventDefault();
    const name = naming.name.trim(), id = naming.id;
    if (!name) return;
    try {
      if (id) await api.queueGroupRename(id, name); else await api.queueGroup(name, pickedNow);
      naming = null; picked = [];
      showToast('ok', id ? 'Renamed.' : `Grouped as "${name}".`);
      await load(true);
    } catch (e) { showToast('err', e.message || 'It could not be saved.'); }
  }

  function showToast(kind, text) {
    toast = { kind, text };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 5000);
  }

  function norm(d) {
    const arr = Array.isArray(d) ? d : (d?.items || d?.queue || d?.results || []);
    return arr.map((q) => ({
      id: q.id ?? q.queue_id,
      name: q.library_file_name ?? q.archive_name ?? q.name ?? q.filename ?? 'Job',
      status: (q.status ?? q.state ?? 'queued').toString(),
      printerId: q.printer_id ?? null,
      printer: q.printer_name ?? q.printer ?? '',
      qty: q.quantity ?? q.amount ?? 1,
      position: q.position ?? 0,
      filament: q.filament_type ?? '',
      timeSec: q.print_time_seconds ?? null,
      targetModel: q.target_model ?? null,
      held: !!q.manual_start,
      projectId: q.project_id ?? null,
      groupId: q.batch_id ?? null,
      group: q.batch_name ?? '',
      grams: q.filament_used_grams || null,
      priority: q.priority ?? 50,
      note: q.note || '',
      filaments: filamentNames(q),
      waiting: waitingText(q),
      heldFor: heldText(q),
      chosen: chosenText(q),
      plateId: q.plate_id ?? null,
      reqMaterials: Array.isArray(q.required_filament_types) ? q.required_filament_types.map((m) => String(m).toUpperCase()) : [],
      unmatched: unmatchedOf(q),
      raw: q
    }));
  }
  function normPrinters(d) {
    const arr = Array.isArray(d) ? d : (d?.printers || d?.items || d?.results || []);
    return arr.map((p) => ({ id: p.id ?? p.printer_id, name: p.name ?? p.model ?? ('Printer ' + (p.id ?? '')), model: (p.model ?? '').toString(), kind: String(p.connection_type || '').toLowerCase() }));
  }

  // ---- a job again: on its own printer, or on another one ----
  let moving = $state(null);       // { q, from }: the row whose other printers are shown
  const ended = (s) => /fail|cancel|skip|complete|done|finish/i.test(s) && !isPending(s);
  const same = (a, b) => (a.library_file_id ? a.library_file_id === b.library_file_id : !!a.archive_id && a.archive_id === b.archive_id);
  const again = (q) => items.some((x) => x.id > q.id && same(q.raw, x.raw) && (isPending(x.status) || isActive(x.status)));
  // What is asked before a job is queued again: { q, from, why, hard, changed, plates }. First what stops it on its printer
  // now, then the plate.
  let ask = $state(null);
  let waitsForPlate = null;        // the farm itself holds a job until the plate is marked clear
  const lined = (id) => items.some((x) => x.printerId === id && !x.held && (isPending(x.status) || isActive(x.status)));
  const plateRule = async () => (waitsForPlate ??= await api.engineSettings().then((s) => String(s?.require_plate_clear) === 'true').catch(() => null));
  async function platesOf(job, printerId = null) {
    return (await plateRule()) ? [] : notClear(job, printers, api.printerStatus, printerId, lined);
  }
  async function copyOf(q) {
    const copy = await copyToPrint(q.raw, printers.find((p) => p.id === q.printerId)?.kind, api.libraryFile, api.archive);
    if (!copy.from) throw new Error(`"${q.name}" can't be printed again: its file isn't in Files anymore. Slice it and send it once more.`);
    return copy;
  }
  // ---- only some of a job's objects ----
  let objectsOf = $state(null);    // { q, again }: the job whose objects are shown
  let showRules = $state(false);
  async function printSome(out) {
    const { q } = objectsOf;
    objectsOf = null;
    await requeue({ ...q, raw: { ...q.raw, skip_objects: out.length ? out : null } });
  }

  async function requeue(q) {
    busyId = q.id;
    try {
      const { from, changed } = await copyOf(q);
      const rows = (await api.queueCheck(checkBody(q.raw, from)).catch(() => null))?.printers;
      const next = { q, from, changed, ...stopsNow(q.raw, rows), plates: await platesOf(q.raw) };
      if (next.why.length || changed || next.plates.length) ask = next; else await queueAgain(next);
    } catch (e) { showToast('err', e.message || 'It could not be queued again.'); }
    finally { busyId = null; }
  }
  async function elsewhereFor(q) {
    busyId = q.id;
    try { moving = { q, from: (await copyOf(q)).from }; } catch (e) { showToast('err', e.message); }
    finally { busyId = null; }
  }
  async function queueAgain({ q, from }, held = false) {
    await api.queueAdd(requeueBody(q.raw, null, held, from));
    ask = null;
    showToast('ok', held ? 'Queued and held. Release it when the printer is ready for it.' : 'Queued again. It starts when its printer is ready.');
    await load(true);
  }
  let asking = $state(false), askErr = $state('');
  // 'go': queue it although something stops it now; the plate is still asked about.
  async function answered(what) {
    if (what === 'go' && ask.plates.length) { ask = { ...ask, why: [], changed: false }; return; }
    asking = true; askErr = '';
    try { await queueAgain(ask, what === 'hold'); } catch (e) { askErr = e.message || 'It could not be queued again.'; }
    finally { asking = false; }
  }
  async function platesAnswered(what) {
    if (what === 'clear') for (const p of ask.plates) await clearPlate(p.name, () => api.clearPlate(p.id));
    await queueAgain(ask, what === 'hold');
  }
  async function moved(p, held) {
    moving = null;
    showToast('ok', held ? `Queued on ${p.name} and held. Release it when the plate is clear.` : `Queued on ${p.name}.${p.waits ? ` It starts once the printer is ready (${p.waits}).` : ''}`);
    await load(true);
  }

  // quiet: read the list again in the background, leaving what is on the screen until the answer is there.
  // The printers whose plate keeps their next job waiting: { id: { name, live } }.
  let plates = $state({});
  async function readPlates() {
    const ids = [...new Set(items.filter((q) => isPending(q.status) && q.printerId != null && /plate/i.test(q.waiting || '')).map((q) => q.printerId))];
    const got = await Promise.all(ids.map((id) => api.printerStatus(id).catch(() => null)));
    plates = Object.fromEntries(ids.map((id, i) => [id, { name: printers.find((p) => p.id === id)?.name || '', live: got[i] }]).filter(([, x]) => x.live?.awaiting_plate_clear));
  }
  async function load(quiet = false) {
    quiet = quiet === true;
    if (!quiet) { loading = true; error = null; }
    try {
      const [q, pr] = await Promise.all([api.queue(), api.printers().catch(() => [])]);
      items = norm(q).sort(queueOrder);
      if (pr.length || !quiet) printers = normPrinters(pr);
      readPlates();
      queueCount.set(items.filter((q) => isPending(q.status)).length);
      error = null;
    } catch (e) {
      if (quiet) return;
      error = e.status === 409 ? 'no-instance' : (e.message || 'engine unreachable');
    } finally {
      loading = false;
    }
  }
  onMount(() => {
    load();
    loadBatch();
    loadProjectNames();
    batchTimer = setInterval(loadBatch, 5000);
    const listTimer = setInterval(() => { if (!document.hidden && busyId == null) load(true); }, 10 * 1000);
    return () => { clearInterval(batchTimer); clearInterval(listTimer); };
  });

  function fmtTime(sec) {
    if (!sec) return '';
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }
  function tone(s) {
    const x = s.toLowerCase();
    if (/print|run/.test(x)) return 'primary';
    if (/pending|queued|wait/.test(x)) return '';
    if (/done|complete|finish/.test(x)) return 'ok';
    if (/error|fail|cancel|stop/.test(x)) return 'danger';
    return '';
  }

  async function act(id, fn, okMsg) {
    busyId = id;
    try {
      await fn();
      if (okMsg) showToast('ok', okMsg);
      await load();
    } catch (e) {
      showToast('err', e.message || 'action failed');
    } finally {
      busyId = null; confirmDel = null;
    }
  }

  async function assign(item, ev) {
    const v = ev.target.value;
    busyId = item.id;
    try { if (!(await moveTo(item, v === '' ? null : Number(v)))) ev.target.value = item.printerId ?? ''; else await load(true); }
    catch (e) { ev.target.value = item.printerId ?? ''; showToast('err', e.message || 'It could not be moved.'); }
    finally { busyId = null; }
  }

  // ---- auto-assign: the jobs without a printer, each to the printer that can take it with the least in line ----
  let routing = $state(false);
  const homeless = $derived(items.filter((q) => q.printerId == null && isPending(q.status) && !q.raw.variants?.length));
  const unassignedCount = $derived(homeless.length);
  let leftOver = $state([]);       // [{ name, why }]: the jobs Auto-assign could not give a printer
  async function smartRoute() {
    if (routing) return;
    routing = true; leftOver = [];
    try {
      const jobs = [];
      for (const q of homeless) jobs.push({ id: q.id, name: q.name, timeSec: q.timeSec, checks: (await api.queuePreflight(q.id).catch(() => null))?.printers || [] });
      const work = {};
      for (const it of items) if (it.printerId != null && !isOver(it.status)) work[it.printerId] = (work[it.printerId] || 0) + (it.timeSec || 1800);
      const { sent, left } = shareOut(jobs, work);
      const failed = [];
      let ok = 0;
      for (const { job, printer } of sent) {
        try { await api.queueUpdate(job.id, { printer_id: printer.id }); ok += 1; }
        catch (e) { failed.push({ name: job.name, why: `${printer.name}: ${e.message || 'the farm did not take it'}` }); }
      }
      leftOver = [...left.map((x) => ({ name: x.job.name, why: x.why })), ...failed];
      await load(true);
      if (ok) showToast('ok', `${ok} job${ok === 1 ? '' : 's'} assigned.${leftOver.length ? ` ${leftOver.length} stayed without a printer.` : ''}`);
      else showToast('err', 'No printer can take these jobs now.');
    } catch (e) {
      showToast('err', e.message || 'The jobs could not be assigned. Try again.');
    } finally { routing = false; }
  }

  // ---- the jobs that ended ----
  async function clearOver() {
    await act('over', async () => {
      // Someone with a part of the printers may not clear the whole farm's: then it is the jobs on this list, one by one.
      try { await api.queueClearHistory(); } catch (e) { if (e.status !== 403) throw e; for (const q of overRows) await api.queueDelete(q.id); }
    }, 'The finished jobs are off the list. History still has their prints.');
  }

  // Put a waiting job before or after another one. Among jobs of another priority it takes theirs, which is said.
  async function place(q, beside, after = false) {
    if (!isPending(beside.status)) return;
    const to = placeJob(items.filter((x) => isPending(x.status)), q.id, beside.id, after);
    if (!to) return;
    await act(q.id, async () => {
      if (to.priority != null) await api.queueUpdate(q.id, { priority: to.priority });
      await api.queueReorder(to.items);
    }, to.priority != null ? `Moved. Its priority is ${priorityText(to.priority).toLowerCase()} now, like the jobs beside it.` : null);
  }
  const move = (q, dir) => { const at = waitingRows.findIndex((x) => x.id === q.id), other = waitingRows[at + dir]; if (other) return place(q, other, dir > 0); };
</script>

<PageTitle page="Print queue" />

<PageHead title="Print queue" description="One queue across your whole fleet.">
  {#snippet actions()}
    {#if !loading && !error && items.length > 0}
      <label class="sr-only" for="q-filter">Show jobs for</label>
      <select id="q-filter" class="input filt" bind:value={filterPrinter}>
        <option value="all">All printers</option>
        <option value="unassigned">No printer picked</option>
        {#each printers as p}<option value={String(p.id)}>{p.name}</option>{/each}
      </select>
    {/if}
    {#if matchLevel}
      <label class="sr-only" for="q-level">Filament must match</label>
      <select data-needs="control" id="q-level" class="input filt" value={matchLevel} onchange={(e) => saveLevel(e.target.value)} disabled={levelSaving} title="How close the loaded filament must be before a job starts">
        {#each LEVELS as [v, label]}<option value={v}>Match: {label}</option>{/each}
      </select>
    {/if}
    <button data-needs="queue" class="btn" onclick={() => (queueProject = { projectId: null })}><Icon name="folder" size={16} />Queue a project</button>
    <button data-needs="control" class="btn" onclick={() => (showRules = true)}><Icon name="wrench" size={16} />Settings</button>
    <button class="btn" onclick={load}><Icon name="refresh" size={16} />Refresh</button>
    {#if !loading && !error && unassignedCount > 0}
      <button data-needs="queue" class="btn btn-primary" onclick={smartRoute} disabled={routing} title="Give each job without a printer to the one that can take it with the least in line">
        <Icon name="bolt" size={16} />{routing ? 'Assigning' : `Auto-assign (${unassignedCount})`}
      </button>
    {/if}
  {/snippet}
</PageHead>

{#if toast}
  <div class="ah-banner {toast.kind === 'ok' ? 'ah-banner--live' : 'ah-banner--bad'}" role="status">{toast.text}</div>
{/if}

{#if leftOver.length}
  <div class="card card-pad left" data-testid="not-assigned">
    <div class="flex gap center"><b>{leftOver.length === 1 ? 'One job has no printer still' : `${leftOver.length} jobs have no printer still`}</b><button class="btn btn-ghost btn-sm" onclick={() => (leftOver = [])}>Close</button></div>
    <ul>{#each leftOver as x}<li>{x.name}. {x.why}</li>{/each}</ul>
  </div>
{/if}

{#if batch}
  {@const steps = batch.steps || []}
  <div class="card batch">
    <div class="bhead">
      <div>
        <span class="eyebrow">Staggered batch</span>
        <h3>{batch.file_name || 'Batch print'}</h3>
        <p class="muted tiny">Heat-up staggered per circuit · max {batch.max_preheat} preheating at once. Printers on different circuits run in parallel.</p>
      </div>
      <div class="flex gap center">
        <button data-needs="queue" class="btn btn-primary btn-sm" onclick={advanceBatch} disabled={batchActing || batchNextIdx < 0}>Start next now</button>
        <button data-needs="queue" class="btn btn-ghost btn-sm danger-text" onclick={cancelBatch} disabled={batchActing}>Cancel batch</button>
      </div>
    </div>
    <div class="steps">
      {#each steps as s, i (s.printerId)}
        {@const ss = stepState(s)}
        {@const tm = batch.temps?.[s.printerId]}
        <div class="bstep {ss.key}">
          <span class="si mono">{i + 1}</span>
          <span class="sp">
            {s.printerName}
            {#if s.circuit}<span class="cchip mono">{s.circuit}</span>{/if}
          </span>
          <span class="sinfo">
            {#if ss.key === 'preheating' && tm}
              <span class="mono ttemp">bed {Math.round(tm.bed)}/{Math.round(tm.bedTarget) || ''}°{#if tm.chamberTarget > 0} · chamber {Math.round(tm.chamber)}/{Math.round(tm.chamberTarget)}°{/if}</span>
            {/if}
          </span>
          <span class="schip {ss.key}">{ss.label}</span>
        </div>
      {/each}
    </div>
  </div>
{/if}

{#if !loading && !error && heldGroups.length}
  <div class="card held">
    <div class="hhead">
      <span class="eyebrow">Held</span>
      <span class="muted tiny">{$can.queue ? 'They wait until you release them.' : 'They wait until someone releases them.'} Then each starts when its printer is ready.</span>
    </div>
    {#each heldGroups as g (g.id)}
      <div class="hgroup">
        <div class="hg">
          <span class="hgn">{g.name}</span>
          <span class="muted tiny">{g.items.length} job{g.items.length === 1 ? '' : 's'}</span>
          {#if g.items.length > 1}<button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => releaseGroup(g)} disabled={busyId != null}>Release all</button>{/if}
        </div>
        {#each g.items as q (q.id)}
          <div class="hrow" class:busy={busyId === q.id}>
            <span class="name">{q.name}<span class="sub">{[q.plateId ? 'plate ' + q.plateId : '', q.printer || (q.targetModel ? 'any ' + q.targetModel : 'no printer yet'), q.qty > 1 ? `${q.qty} copies` : '', fmtTime(q.timeSec) ? `about ${fmtTime(q.timeSec)}` : '', fmtWeight(q.grams), q.priority !== 50 ? `${priorityText(q.priority).toLowerCase()} priority` : ''].filter(Boolean).join(' · ')}</span>
              {@render extras(q)}
              {#if q.heldFor}<span class="sub" data-testid="held-for">{q.heldFor}</span>{/if}</span>
            <span class="acts">
              <button data-needs="queue" class="btn btn-sm" onclick={() => (editing = q)} disabled={busyId === q.id}>Edit</button>
              <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => (objectsOf = { q, again: false })} disabled={busyId === q.id}>Objects</button>
              <button data-needs="queue" class="btn btn-primary btn-sm" onclick={() => release(q)} disabled={busyId === q.id}>Release</button>
              {#if confirmDel === q.id}
                <button class="btn btn-danger btn-sm" onclick={() => act(q.id, () => api.queueDelete(q.id), 'Removed from queue.')} disabled={busyId === q.id}>Confirm</button>
                <button class="btn btn-ghost btn-sm" onclick={() => (confirmDel = null)}>Keep</button>
              {:else}
                <button data-needs="queue" class="ib" title="Remove" onclick={() => (confirmDel = q.id)} disabled={busyId === q.id} aria-label="Remove"><Icon name="x" size={14} /></button>
              {/if}
            </span>
          </div>
          {@render cannot(q)}
        {/each}
      </div>
    {/each}
  </div>
{/if}

{#if moving}
  <RequeueDialog job={moving.q.raw} from={moving.from} {printers} {fromHub} {platesOf} onclose={() => (moving = null)} onsent={moved} />
{/if}

{#if objectsOf}
  <JobObjectsDialog job={objectsOf.q.raw} again={objectsOf.again} onclose={() => (objectsOf = null)} onagain={printSome}
    ondone={async (out) => { objectsOf = null; showToast('ok', out.length ? `It leaves out ${out.length} object${out.length === 1 ? '' : 's'}.` : 'It prints everything.'); await load(true); }} />
{/if}
{#if showRules}<QueueRulesDialog onclose={() => { showRules = false; waitsForPlate = null; }} />{/if}

{#if ask}
  {@const first = ask.why.length > 0 || ask.changed}
  <ModalShell title={first ? `Print it again on ${ask.q.printer || 'its printer'}?` : ask.plates.some((p) => p.printing) ? 'Will the plate be clear?' : 'Is the plate clear?'} subtitle={ask.q.name} width="460px" busy={asking} onclose={() => (ask = null)}>
    {#if first}
      {#if ask.why.length}<p class="now" data-testid="stops-now">{ask.q.printer || 'Its printer'} isn't ready for this print now. {ask.why.join(' ')}</p>{/if}
      {#if ask.changed}<p class="now" data-testid="file-changed">The file in Files has changed since this print. The new version is what prints.</p>{/if}
      <div class="again">
        {#if !ask.hard}<button data-needs="queue" class="btn btn-primary" disabled={asking} onclick={() => answered('go')}>Queue it anyway</button>{/if}
        <button data-needs="queue" class="btn" class:btn-primary={ask.hard} disabled={asking} onclick={() => answered('hold')}>Queue it, but hold it until I release it</button>
        <button data-needs="queue" class="btn" disabled={asking} onclick={() => { moving = { q: ask.q, from: ask.from }; ask = null; }}>Print it on another printer</button>
      </div>
      {#if askErr}<p class="why" role="alert">{askErr}</p>{/if}
    {:else}
      <PlateQuestion plates={ask.plates} onpick={platesAnswered} />
    {/if}
  </ModalShell>
{/if}

{#snippet cannot(q)}
  {@const asks = releasing[q.id]}
  {#if asks}
    <div class="rel" data-testid="cannot-start" use:intoView>
      {#if !asks.filament && !asks.plate}<p>No printer can take it right now:</p>{/if}
      <ul>{#each asks.reasons as r}<li>{r}</li>{/each}</ul>
      <div class="flex gap">
        <button class="btn btn-sm" onclick={() => doRelease(q, !!asks.filament, asks.first)} disabled={busyId === q.id}>{asks.filament || asks.plate ? 'Print it anyway' : asks.first ? 'Put it first anyway' : 'Release anyway'}</button>
        <button class="btn btn-ghost btn-sm" onclick={() => delete releasing[q.id]}>{q.held ? 'Keep it held' : 'Leave it as it is'}</button>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet extras(q)}
  {#if q.filaments.length || q.groupId}
    <span class="tags">
      {#if q.groupId}<span class="tag group">{q.group || 'Group'}</span>{/if}
      {#each q.filaments as f}<span class="tag">{#if f.color}<i style="background:{f.color}"></i>{/if}{f.name}</span>{/each}
    </span>
  {/if}
  {#if q.raw.skip_objects?.length}<span class="sub">Leaves out {q.raw.skip_objects.length} object{q.raw.skip_objects.length === 1 ? '' : 's'}</span>{/if}
  {#if q.note}<span class="note" data-testid="note">{q.note}</span>{/if}
{/snippet}

{#snippet jobRow(q, i)}
  <div class="row" class:busy={busyId === q.id} class:over={over === q.id} class:lifted={dragging?.id === q.id} role="group" aria-label={q.name} draggable={isPending(q.status) && $can.queue}
    ondragstart={(e) => dragStart(e, q)} ondragend={() => (dragging = over = null)}
    ondragover={(e) => { if (dragging && inOrder && isPending(q.status)) { e.preventDefault(); over = q.id; } }} ondrop={(e) => drop(e, { row: q })}>
    <span class="muted pos num">{i == null ? '' : i + 1}{#if isPending(q.status)}<input data-needs="queue" type="checkbox" checked={picked.includes(q.id)} onchange={() => pick(q.id)} aria-label="Select {q.name}" />{/if}</span>
    <span class="name">
      <span>{q.name}</span>
      {#if q.plateId || q.qty > 1 || q.priority !== 50 || q.raw.max_retries}<span class="sub">{[q.plateId ? `plate ${q.plateId}` : '', q.qty > 1 ? `${q.qty} copies` : '', q.priority !== 50 ? `${priorityText(q.priority).toLowerCase()} priority` : '', q.raw.retry_count ? `try ${q.raw.retry_count + 1} of ${q.raw.max_retries + 1}` : q.raw.max_retries && isPending(q.status) ? `${q.raw.max_retries} ${q.raw.max_retries === 1 ? 'retry' : 'retries'} if it fails` : ''].filter(Boolean).join(' · ')}</span>{/if}
      {@render extras(q)}
      {#if /fail/i.test(q.status)}
        {#each failure(q.raw.error_message).slice(0, 2) as f}
          <span class="why" data-testid="why-failed">{f.text}{#if f.code && !f.text.includes(f.code)}{' '}<span class="code">Code {f.code}</span>{/if}</span>
        {/each}
      {/if}
      {#if canRequeue(q.raw) && again(q)}<span class="sub">It is in the queue again.</span>{/if}
    </span>
    <span>
      {#if isActive(q.status) || ended(q.status) || q.raw.variants?.length}
        <span>{q.printer || (q.raw.variants?.length ? 'Any ' + q.raw.variants.map((v) => v.target_model).join(' or ') : '')}</span>
      {:else}
        <select data-needs="queue" class="input sel" value={q.printerId ?? ''} onchange={(e) => assign(q, e)} disabled={busyId === q.id} aria-label="Printer for {q.name}">
          <option value="">{q.raw.target_group_name ? 'Any in ' + q.raw.target_group_name : q.targetModel ? 'Any ' + q.targetModel : 'No printer yet'}</option>
          {#each printers as p}<option value={p.id}>{p.name}</option>{/each}
        </select>
        <span data-lacks="queue">{q.printer || (q.targetModel ? 'Any ' + q.targetModel : 'No printer yet')}</span>
      {/if}
      {#if q.chosen}<span class="sub" data-testid="chosen">{q.chosen}</span>{/if}
    </span>
    <span class="st"><span class="chip {tone(q.status)}">{statusText(String(q.status || '').replace(/^./, (c) => c.toUpperCase()))}</span>
      {#if q.unmatched}
        <span class="fwarn">Filament doesn't match on {q.unmatched}.
          {#if fromHub}<a data-needs="queue" href="/farm/jobs/{q.id}/filament" data-sveltekit-reload>Map filament</a>{:else}Load the right filament, or map it in the hub.{/if}
        </span>
      {:else if q.waiting}<span class="sub" data-testid="waiting">{q.waiting}</span>{/if}
      {#if plates[q.printerId]}<PrinterStatus id={q.printerId} name={plates[q.printerId].name} live={plates[q.printerId].live} onchange={() => load(true)} />{/if}
    </span>
    <span class="num cell">{fmtTime(q.timeSec)}</span>
    <span class="num cell">{fmtWeight(q.grams)}</span>
    <span class="acts">
      {#if stopping === q.id}
        <button data-needs="control" class="btn btn-danger btn-sm" onclick={() => { stopping = null; act(q.id, () => api.queueStop(q.id), 'Stopped.'); }} disabled={busyId === q.id}>Stop it</button>
        <button class="btn btn-ghost btn-sm" onclick={() => (stopping = null)}>Go on</button>
      {:else if confirmDel === q.id}
        <button class="btn btn-danger btn-sm" onclick={() => act(q.id, () => api.queueDelete(q.id), 'Removed from queue.')} disabled={busyId === q.id}>Remove</button>
        <button class="btn btn-ghost btn-sm" onclick={() => (confirmDel = null)}>Keep</button>
      {:else}
        {#if isPending(q.status)}
          <button data-needs="queue" class="btn btn-sm" onclick={() => printNow(q)} disabled={busyId === q.id} title="Put it first in the queue, to start as soon as its printer is ready">Print</button>
        {:else if isActive(q.status)}
          <button data-needs="control" class="btn btn-ghost btn-sm danger-text" onclick={() => (stopping = q.id)} disabled={busyId === q.id} title="Stop this print">Stop</button>
        {:else if canRequeue(q.raw) && !again(q)}
          <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => requeue(q)} disabled={busyId === q.id} title="Print it again on the same printer">{wasPrinted(q.raw) ? 'Reprint' : 'Requeue'}</button>
        {/if}
        <button data-needs="queue" class="ib" onclick={(e) => openMenu(e, q)} disabled={busyId === q.id} aria-label="More for {q.name}" aria-haspopup="menu" aria-expanded={menu?.id === q.id}><Icon name="dots" size={14} /></button>
      {/if}
    </span>
  </div>
  {@render cannot(q)}
  {#if menu?.id === q.id}
    <div class="menu" role="menu" style="right:{menu.right}px;{menu.top != null ? `top:${menu.top}px` : `bottom:${menu.bottom}px`}">
      {#if isPending(q.status)}
        <button data-needs="queue" role="menuitem" onclick={() => (editing = q)}>Edit</button>
        <button data-needs="queue" role="menuitem" onclick={() => duplicate(q)}>Duplicate</button>
        <button data-needs="queue" role="menuitem" onclick={() => (objectsOf = { q, again: false })}>Leave objects out</button>
        <button data-needs="queue" role="menuitem" onclick={() => move(q, -1)} disabled={!inOrder || waitingRows[0]?.id === q.id}>Move up</button>
        <button data-needs="queue" role="menuitem" onclick={() => move(q, 1)} disabled={!inOrder || waitingRows.at(-1)?.id === q.id}>Move down</button>
      {/if}
      {#if canRequeue(q.raw) && !again(q)}<button data-needs="queue" role="menuitem" onclick={() => elsewhereFor(q)}>Print on another printer</button>{/if}
      {#if canRequeue(q.raw) && !again(q)}<button data-needs="queue" role="menuitem" onclick={() => (objectsOf = { q, again: true })}>Print some of it again</button>{/if}
      {#if q.groupId}
        <button data-needs="queue" role="menuitem" onclick={() => (naming = { id: q.groupId, name: q.group })}>Rename group</button>
        {#if isPending(q.status)}<button data-needs="queue" role="menuitem" onclick={() => act(q.id, () => api.queueUngroup(q.groupId), 'The jobs are on their own again.')}>Ungroup</button>{/if}
      {/if}
      {#if !isActive(q.status)}<button data-needs="queue" role="menuitem" class="danger-text" onclick={() => (confirmDel = q.id)}>Remove</button>{/if}
    </div>
  {/if}
{/snippet}

<svelte:window onclick={(e) => { if (menu && !e.target.closest?.('[aria-haspopup="menu"]')) menu = null; }} onkeydown={(e) => { if (e.key === 'Escape') menu = null; }} />

{#if editing}
  <QueueEditDialog job={editing.raw} {printers} levels={LEVELS} farmLevel={matchLevel} onclose={() => (editing = null)} onsave={saveEdit} />
{/if}

{#if otherFile}
  <OtherFileDialog job={otherFile.q.raw} printer={otherFile.p} {fromHub} onclose={() => (otherFile = null)} onpick={pickedFile} />
{/if}

{#if naming}
  <ModalShell title={naming.id ? 'Rename group' : `Group ${pickedNow.length} job${pickedNow.length === 1 ? '' : 's'}`} width="420px" onclose={() => (naming = null)}>
    <form id="q-group" onsubmit={nameGroup}><div class="field"><label for="q-group-name">Name</label><input id="q-group-name" maxlength="255" bind:value={naming.name} placeholder="For example: Restock, week 2" /></div></form>
    {#snippet footer()}<button class="btn btn-ghost" onclick={() => (naming = null)}>Cancel</button><button class="btn btn-primary" form="q-group" disabled={!naming.name.trim()}>{naming.id ? 'Rename' : 'Group'}</button>{/snippet}
  </ModalShell>
{/if}

{#if queueProject}
  <QueueProjectDialog {printers} projectId={queueProject.projectId} onclose={() => (queueProject = null)} ondone={queuedProject} />
{/if}

{#if loading}
  <div class="card card-pad muted">Loading queue</div>
{:else if error === 'no-instance'}
  <div class="card card-pad"><p class="muted">Provision your instance from the <a href="{basePath}/app">overview</a> first.</p></div>
{:else if error}
  <EngineError {error} onretry={load} />
{:else if liveItems.length === 0 && heldItems.length}
  <div class="card card-pad muted flt-empty">Nothing else is queued.</div>
{:else if items.length === 0}
  <div class="card card-pad empty">
    <div class="ic"><Icon name="list-queue" size={28} /></div>
    <h3>Queue is empty</h3>
    <p class="muted">Slice a model or add a G-code file to the queue, jobs across your whole fleet show up here.</p>
    <a class="btn btn-primary" href="{basePath}/app/files">Go to files</a>
  </div>
{:else if shownItems.length === 0}
  <div class="card card-pad muted flt-empty">
    No queued jobs for this filter.
    <button class="btn btn-ghost btn-sm" onclick={() => (filterPrinter = 'all')}>Show all</button>
  </div>
{:else}
  {#if pickedNow.length}
    <div class="card pickbar" data-needs="queue">
      <span>{pickedNow.length} job{pickedNow.length === 1 ? '' : 's'} selected</span>
      <button class="btn btn-sm btn-primary" onclick={() => (naming = { id: null, name: '' })}>Group them</button>
      <button class="btn btn-ghost btn-sm" onclick={() => (picked = [])}>Clear</button>
    </div>
  {/if}
  {#if dragging}
    <div class="card drops" data-testid="drop-printers">
      <span class="muted tiny">Drop on a printer to move the job there{inOrder ? ', or on a row to change the order' : ''}.</span>
      <div class="flex gap wrap">
        {#each printers as p (p.id)}
          <div class="drop" class:over={over === 'p' + p.id} class:here={p.id === dragging.printerId} role="listitem"
            ondragover={(e) => { e.preventDefault(); over = 'p' + p.id; }} ondragleave={() => (over = null)} ondrop={(e) => drop(e, { printer: p.id })}>{p.name}</div>
        {/each}
      </div>
    </div>
  {/if}
  <div class="card list" onscroll={() => (menu = null)}>
    <div class="row head-row">
      <button class="th num" onclick={(e) => sortBy(e, null)} title="Sort by the queue's order">#</button>
      {#each COLUMNS as [by, label, cls] (by)}
        <button class="th {cls || ''}" data-col={by} onclick={(e) => sortBy(e, by)} title="Sort by this. Hold Shift to add it to the sorting." aria-label="{label}{sorted(by) ? (sorted(by).down ? ', sorted down' : ', sorted up') : ''}">
          {label}{#if sorted(by)}<Icon name={sorted(by).down ? 'down' : 'up'} size={12} />{#if order.length > 1}<sup>{order.indexOf(sorted(by)) + 1}</sup>{/if}{/if}
        </button>
      {/each}
      <span></span>
    </div>
    {#each rows as q, i (q.id)}{@render jobRow(q, i)}{/each}
    {#if overRows.length}
      <div class="over-head"><b>Finished</b><span class="muted tiny">{overRows.length} job{overRows.length === 1 ? '' : 's'} that ended</span>
        {#if clearing}
          <span class="muted tiny">Take them all off the list? Their prints stay in History.</span>
          <button data-needs="control" class="btn btn-sm" onclick={() => { clearing = false; clearOver(); }} disabled={busyId != null}>Clear them</button><button class="btn btn-ghost btn-sm" onclick={() => (clearing = false)}>Keep them</button>
        {:else if !filtered}<button data-needs="control" class="btn btn-ghost btn-sm" onclick={() => (clearing = true)}>Clear finished</button>{/if}
      </div>
      {#each overRows as q (q.id)}{@render jobRow(q, null)}{/each}
    {/if}
  </div>
  {#if printers.length === 0 && $can.owner}
    <p class="muted hint">No printers yet: the jobs wait until you <a href="{basePath}/app/printers/add">add a printer</a>.</p>
  {/if}
{/if}

<style>
  .held { padding: 14px 16px; flex: none; border-color: var(--ah-chip-live-line); }
  .hhead { display: flex; align-items: baseline; gap: 0.8rem; margin-bottom: 0.5rem; flex-wrap: wrap; }
  .hgroup { margin-top: 0.5rem; }
  .hg { display: flex; align-items: center; gap: 0.7rem; padding: 0.3rem 0; border-bottom: 1px solid var(--ah-row-line); }
  .hgn { font-weight: 600; }
  .hrow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 4px; border-bottom: 1px solid var(--ah-row-line); }
  .hrow.busy { opacity: 0.55; }
  .rel { margin: 0.2rem 0 0.6rem; padding: 0.6rem 0.8rem; border: 1px solid rgba(255,179,138,0.35); background: rgba(255,179,138,0.07); border-radius: var(--radius-sm); font-size: 0.86rem; }
  .rel p { margin: 0 0 0.3rem; }
  .left { flex: none; font-size: 0.9rem; }
  .left ul { margin: 0.4rem 0 0 1.1rem; padding: 0; }
  .rel ul { margin: 0 0 0.5rem 1.1rem; padding: 0; }
  .tiny { font-size: 0.78rem; }
    .filt { width: auto; }
  .flt-empty { display: flex; align-items: center; gap: 0.8rem; }
  .empty { text-align: center; padding: 40px; display: flex; flex-direction: column; align-items: center; }
  .empty .ic { width: 56px; height: 56px; border-radius: 16px; background: var(--ah-chip-live-bg); color: var(--ah-accent); display: grid; place-items: center; margin-bottom: 10px; }
  .empty p { max-width: 46ch; margin: 0.6rem auto 1.4rem; }
  .over-head { display: flex; align-items: center; flex-wrap: wrap; gap: 0.7rem; padding: 14px 14px 8px; border-bottom: 1px solid var(--ah-row-line); }
  .list { overflow: auto; min-height: 0; flex: 0 1 auto; padding: 4px 6px; }
  .row { display: grid; grid-template-columns: 46px minmax(0, 1.6fr) minmax(130px, 170px) minmax(120px, 1fr) 62px 62px 128px; gap: 14px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--ah-row-line); }
  .row:last-child { border-bottom: none; }
  .row.busy { opacity: 0.55; }
  .head-row { position: sticky; top: 0; z-index: 1; background: var(--ah-table-head); font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 600; color: var(--ah-text-2); border-radius: 12px 12px 0 0; }
  .th { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 0.25rem; }
  .th:hover { color: var(--ah-text); }
  .th:focus-visible { box-shadow: var(--ah-focus); border-radius: 4px; }
  .th.num { justify-content: flex-end; }
  .th.num:first-child { justify-content: flex-start; }
  .cell { text-align: right; font-size: calc(13px * var(--ophq-text-scale, 1)); white-space: nowrap; }
  .pos { display: flex; align-items: center; gap: 0.4rem; }
  .row.lifted { opacity: 0.4; }
  .row.over { box-shadow: inset 0 2px 0 var(--ah-accent); }
  .row[draggable='true'] { cursor: grab; }
  .st { display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem; }
  .st .sub { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .name { overflow-wrap: anywhere; }
  .tags { display: flex; flex-wrap: wrap; gap: 0.3rem; font-weight: 400; }
  .tag { display: inline-flex; align-items: center; gap: 0.3rem; font-size: calc(11.5px * var(--ophq-text-scale, 1)); padding: 1px 7px; border: 1px solid var(--ah-field-line); border-radius: 999px; color: var(--ah-text-2); }
  .tag i { width: 9px; height: 9px; border-radius: 50%; border: 1px solid var(--ah-field-line); }
  .tag.group { color: var(--ah-text); border-color: var(--ah-chip-live-line); }
  .note { font-size: calc(12.5px * var(--ophq-text-scale, 1)); font-weight: 400; padding-left: 0.5rem; border-left: 2px solid var(--ah-accent); white-space: pre-line; overflow-wrap: anywhere; }
  .menu { position: fixed; z-index: 40; min-width: 180px; padding: 6px; display: flex; flex-direction: column; background: var(--ah-solid-panel); border: 1px solid var(--ah-field-line); border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,0.35); }
  .menu button { all: unset; cursor: pointer; padding: 8px 10px; border-radius: 8px; font-size: calc(13.5px * var(--ophq-text-scale, 1)); }
  .menu button:hover:not(:disabled), .menu button:focus-visible { background: var(--ah-glass); }
  .menu button:disabled { opacity: 0.4; cursor: default; }
  .menu .danger-text { color: var(--ophq-danger); }
  .pickbar { display: flex; align-items: center; gap: 0.7rem; padding: 10px 14px; flex: none; }
  .drops { padding: 12px 14px; flex: none; border-color: var(--ah-chip-live-line); }
  .drops .wrap { flex-wrap: wrap; margin-top: 0.5rem; }
  .drop { padding: 0.6rem 1rem; border: 1px dashed var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); font-size: 0.9rem; }
  .drop.over { border-color: var(--ah-accent); background: var(--ah-chip-live-bg); }
  .drop.here { opacity: 0.5; }
  .name { font-weight: 500; display: flex; flex-direction: column; gap: 0.15rem; }
  .name .sub { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-3); font-weight: 400; }
  .now { margin: 0 0 0.9rem; font-size: 0.92rem; }
  .again { display: flex; flex-direction: column; gap: 0.5rem; }
  .again .btn { width: 100%; justify-content: center; }
  .why { font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 400; color: var(--ah-chip-bad-text); }
  .why .code { opacity: 0.75; }
  .fwarn { font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 400; color: var(--ophq-accent); }
  .fwarn a { color: inherit; text-decoration: underline; font-weight: 600; }
  .sel { min-height: 34px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .acts { display: flex; gap: 0.35rem; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .ib { background: var(--ah-glass); border: 1px solid var(--ah-field-line); color: var(--ah-text); border-radius: var(--ah-radius-btn-sm); width: 32px; height: 32px; cursor: pointer; display: inline-grid; place-items: center; }
  .ib:hover:not(:disabled) { border-color: var(--ophq-primary); color: var(--ophq-text); }
  .ib:disabled { opacity: 0.35; cursor: default; }
  .danger-text { color: var(--ophq-danger); }
  .hint { margin: 0; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .batch { padding: 16px 18px; border-color: var(--ah-chip-live-line); flex: none; }
  .bhead { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; margin-bottom: 0.9rem; }
  .bhead h3 { margin: 0.2rem 0 0.2rem; font-size: 1.05rem; }
  .bhead .tiny { font-size: 0.78rem; margin: 0; max-width: 60ch; }
  .steps { display: flex; flex-direction: column; gap: 0.4rem; }
  .bstep { display: grid; grid-template-columns: 26px 1fr auto auto; gap: 0.8rem; align-items: center; padding: 0.5rem 0.7rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); }
  .bstep .si { color: var(--ophq-muted); font-size: 0.82rem; }
  .bstep .sp { font-size: 0.9rem; display: flex; align-items: center; gap: 0.5rem; }
  .cchip { font-size: 0.7rem; padding: 0.08rem 0.4rem; border-radius: 999px; border: 1px solid var(--ophq-border); color: var(--ophq-text-2); background: var(--ophq-bg-2); }
  .ttemp { font-size: 0.76rem; color: var(--ophq-text-2); }
  .schip { font-size: 0.72rem; padding: 0.12rem 0.5rem; border-radius: 999px; border: 1px solid var(--ophq-border); color: var(--ophq-text-2); white-space: nowrap; }
  .schip.preheating { color: var(--ophq-accent); border-color: rgba(255,179,138,0.35); background: rgba(255,179,138,0.08); }
  .schip.ready { color: var(--ophq-success); border-color: rgba(155,226,143,0.3); background: rgba(155,226,143,0.08); }
  .schip.waiting { color: var(--ophq-muted); }
  .schip.timeout { color: var(--ophq-danger); border-color: rgba(230,103,103,0.3); background: rgba(230,103,103,0.08); }
  .bstep.preheating { border-color: rgba(255,179,138,0.28); }
  .toast { padding: 0.7rem 1rem; border-radius: var(--radius-sm); margin-bottom: 1.1rem; font-size: 0.9rem; border: 1px solid; }
  .toast.ok { color: var(--ophq-success); border-color: rgba(155,226,143,0.3); background: rgba(155,226,143,0.08); }
  .toast.err { color: var(--ophq-danger); border-color: rgba(230,103,103,0.3); background: rgba(230,103,103,0.08); }
  @media (max-width: 1100px) { .row { grid-template-columns: 46px minmax(0, 1fr) 150px 130px 58px 58px 120px; gap: 10px; } }
  @media (max-width: 780px) {
    .row { grid-template-columns: 46px minmax(0, 1fr) auto auto; row-gap: 0.5rem; }
    .row:not(.head-row) > :nth-child(n + 3) { grid-column: 2 / -1; }
    .row:not(.head-row) > .cell { grid-column: auto; text-align: left; }
    .row:not(.head-row) > .cell:nth-child(5) { grid-column: 2; }
    .head-row { display: flex; flex-wrap: wrap; }
    .acts { justify-content: flex-start; }
  }
</style>
