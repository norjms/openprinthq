<script>
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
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
  import { canRequeue, checkBody, copyToPrint, failure, notClear, requeueBody, stopsNow, wasPrinted } from '#lib/requeue.js';
  import { queueCount } from '#lib/stores/queueCount.js';

  let loading = $state(true);
  let error = $state(null);
  let items = $state([]);
  let printers = $state([]);
  let busyId = $state(null);      // queue item id with an action in flight
  let confirmDel = $state(null);  // id pending delete confirmation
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
    loadHubNav().then((n) => (fromHub = !!n?.fromHub)).catch(() => {});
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
  let releasing = $state(null);          // { item, reasons: [..], code, text } while asking before release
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
  async function release(q) {
    busyId = q.id;
    try {
      const pre = await api.queuePreflight(q.id).catch(() => null);
      const list = pre?.printers || [];
      const ready = list.some((p) => (p.reasons || []).every((r) => WAITING.test(r)));
      if (list.length && !ready) {
        releasing = { item: q, reasons: list.map((p) => `${p.name}: ${(p.reasons || []).filter((r) => !WAITING.test(r)).join(', ')}`) };
        return;
      }
      await doRelease(q, false);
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
  async function doRelease(q, skipFilament) {
    busyId = q.id;
    try {
      await api.queueRelease(q.id, skipFilament);
      releasing = null;
      showToast('ok', 'Released. It starts when its printer is ready.');
      await load();
    } catch (e) {
      const text = e.status === 409 ? filamentText(e.detail?.detail) : null;
      if (text) releasing = { item: q, reasons: [text], filament: true };
      else { releasing = null; showToast('err', e.message || 'could not release it'); }
    } finally { busyId = null; }
  }
  async function releaseGroup(g) {
    for (const q of g.items) {
      busyId = q.id;
      try { await api.queueRelease(q.id, false); }
      catch (e) { showToast('err', `${q.name}: ${filamentText(e.detail?.detail) || e.message || 'not released'}`); }
    }
    busyId = null;
    await load();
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
  async function platesOf(job, printerId = null) {
    waitsForPlate ??= await api.engineSettings().then((s) => String(s?.require_plate_clear) === 'true').catch(() => null);
    return waitsForPlate ? [] : notClear(job, printers, api.printerStatus, printerId, lined);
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
    if (what === 'clear') for (const p of ask.plates) await api.clearPlate(p.id);
    await queueAgain(ask, what === 'hold');
  }
  async function moved(p, held) {
    moving = null;
    showToast('ok', held ? `Queued on ${p.name} and held. Release it when the plate is clear.` : `Queued on ${p.name}.${p.waits ? ` It starts once the printer is ready (${p.waits}).` : ''}`);
    await load(true);
  }

  // quiet: read the list again in the background, leaving what is on the screen until the answer is there.
  async function load(quiet = false) {
    quiet = quiet === true;
    if (!quiet) { loading = true; error = null; }
    try {
      const [q, pr] = await Promise.all([api.queue(), api.printers().catch(() => [])]);
      items = norm(q).sort((a, b) => a.position - b.position);
      if (pr.length || !quiet) printers = normPrinters(pr);
      queueCount.set(items.length);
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

  const isActive = (s) => /print|run|start/i.test(s) && !/pending|queued|wait/i.test(s);
  const isPending = (s) => /pending|queued|wait/i.test(s);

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
    const printer_id = v === '' ? null : Number(v);
    await act(item.id, () => api.queueUpdate(item.id, { printer_id }),
      printer_id ? 'Assigned to printer.' : 'Set to unassigned.');
  }

  // ---- smart routing (#18): auto-assign unassigned jobs to the best printer ----
  let routing = $state(false);
  const unassignedCount = $derived(items.filter((q) => q.printerId == null && isPending(q.status)).length);

  function modelMatch(a, b) {
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    a = norm(a); b = norm(b);
    return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
  }

  async function smartRoute() {
    if (routing) return;
    routing = true;
    try {
      // 1) Build each printer's capability profile from live status.
      const caps = await Promise.all(printers.map(async (p) => {
        let st = null; try { st = await api.printerStatus(p.id); } catch { /* offline */ }
        const connected = !!st?.connected;
        const state = String(st?.state || (connected ? 'idle' : 'offline')).toLowerCase();
        const busy = /print|run|pause/.test(state);
        const materials = new Set();
        for (const unit of (st?.ams || [])) for (const tray of (unit.tray || unit.trays || [])) {
          const m = String(tray.material || tray.tray_type || tray.type || '').toUpperCase(); if (m) materials.add(m);
        }
        // A printer can't print from its external holder while a Filament Track Switch is connected.
        for (const tray of st?.fila_switch?.installed ? [] : [st?.vt_tray || []].flat()) {
          const m = String(tray.material || tray.tray_type || '').toUpperCase(); if (m) materials.add(m);
        }
        return { id: p.id, name: p.name, model: p.model, connected, busy, materials };
      }));

      // 2) Current load per printer (assigned, not-yet-done work) for balancing.
      const load = {};
      for (const it of items) if (it.printerId != null && isPending(it.status)) load[it.printerId] = (load[it.printerId] || 0) + (it.timeSec || 1800) + 1;

      // 3) Route each unassigned pending item.
      const targets = items.filter((q) => q.printerId == null && isPending(q.status)).sort((a, b) => a.position - b.position);
      const assignments = [];
      const skipped = [];
      for (const it of targets) {
        let pool = caps.filter((c) => c.connected);
        if (it.targetModel) { const m = pool.filter((c) => modelMatch(c.model, it.targetModel)); if (m.length) pool = m; }
        if (it.reqMaterials.length) {
          const m = pool.filter((c) => it.reqMaterials.every((rm) => [...c.materials].some((cm) => cm.includes(rm) || rm.includes(cm))));
          if (m.length) pool = m;   // strong preference; fall back to model/connected pool if none loaded
        }
        if (pool.length === 0) { skipped.push(it); continue; }
        // Pick least-loaded; tie-break idle over busy.
        pool.sort((a, b) => (load[a.id] || 0) - (load[b.id] || 0) || (a.busy - b.busy));
        const chosen = pool[0];
        assignments.push({ it, printerId: chosen.id });
        load[chosen.id] = (load[chosen.id] || 0) + (it.timeSec || 1800) + 1;
      }

      if (assignments.length === 0) {
        showToast('err', skipped.length ? 'No connected printer matches the queued jobs.' : 'Nothing to route.');
        return;
      }
      for (const a of assignments) {
        try { await api.queueUpdate(a.it.id, { printer_id: a.printerId }); } catch { /* keep going */ }
      }
      await load2();
      const msg = `Routed ${assignments.length} job${assignments.length > 1 ? 's' : ''}` + (skipped.length ? `, ${skipped.length} left unassigned (no match).` : '.');
      showToast('ok', msg);
    } catch (e) {
      showToast('err', e.message || 'routing failed');
    } finally { routing = false; }
  }
  // load() is defined above; alias for clarity in async flows.
  const load2 = () => load();

  // Move an item up/down by swapping with its neighbor, then send the full order.
  async function move(idx, dir) {
    const j = idx + dir;
    const list = liveItems;
    if (j < 0 || j >= list.length) return;
    const reordered = list.slice();
    [reordered[idx], reordered[j]] = [reordered[j], reordered[idx]];
    const payload = reordered.map((it, i) => ({ id: it.id, position: i + 1 }));
    await act(list[idx].id, () => api.queueReorder(payload));
  }
</script>

<PageTitle page="Print queue" />

<PageHead title="Print queue" description="One queue across your whole fleet.">
  {#snippet actions()}
    {#if !loading && !error && items.length > 0}
      <label class="sr-only" for="q-filter">Show jobs for</label>
      <select id="q-filter" class="input filt" bind:value={filterPrinter}>
        <option value="all">All printers</option>
        <option value="unassigned">Unassigned</option>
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
      <button data-needs="queue" class="btn btn-primary" onclick={smartRoute} disabled={routing} title="Assign unassigned jobs to the best-matched printer (material, model, load)">
        <Icon name="bolt" size={16} />{routing ? 'Routing' : `Auto-assign (${unassignedCount})`}
      </button>
    {/if}
  {/snippet}
</PageHead>

{#if toast}
  <div class="ah-banner {toast.kind === 'ok' ? 'ah-banner--live' : 'ah-banner--bad'}" role="status">{toast.text}</div>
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
      <span class="muted tiny">{$can.queue ? 'Waiting for you to release them.' : 'Waiting for someone to release them.'} Each starts when its printer is ready.</span>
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
            <span class="name">{q.name}<span class="sub">{[q.plateId ? 'plate ' + q.plateId : '', q.printer || (q.targetModel ? 'any ' + q.targetModel : 'any printer'), q.qty > 1 ? `${q.qty} copies` : '', fmtTime(q.timeSec) ? `about ${fmtTime(q.timeSec)}` : ''].filter(Boolean).join(' · ')}</span>{#if q.raw.skip_objects?.length}<span class="sub">Leaves out {q.raw.skip_objects.length} object{q.raw.skip_objects.length === 1 ? '' : 's'}</span>{/if}</span>
            <span class="acts">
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
          {#if releasing?.item?.id === q.id}
            <div class="rel">
              <p>{releasing.filament ? '' : 'No printer can take it right now:'}</p>
              <ul>{#each releasing.reasons as r}<li>{r}</li>{/each}</ul>
              <div class="flex gap">
                <button class="btn btn-sm" onclick={() => doRelease(q, !!releasing.filament)} disabled={busyId === q.id}>Release anyway</button>
                <button class="btn btn-ghost btn-sm" onclick={() => (releasing = null)}>Keep it held</button>
              </div>
            </div>
          {/if}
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
{#if showRules}<QueueRulesDialog onclose={() => (showRules = false)} />{/if}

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
  <div class="card list">
    <div class="row head-row"><span>#</span><span>Job</span><span>Printer</span><span>Status</span><span class="ar">Actions</span></div>
    {#each shownItems as q, i (q.id)}
      <div class="row" class:busy={busyId === q.id}>
        <span class="muted pos num">{i + 1}</span>
        <span class="name">
          {q.name}
          <span class="sub">{[q.qty > 1 ? `${q.qty} copies` : '', q.filament, fmtTime(q.timeSec) ? `about ${fmtTime(q.timeSec)}` : ''].filter(Boolean).join(' · ')}</span>
          {#if q.raw.skip_objects?.length}<span class="sub">Leaves out {q.raw.skip_objects.length} object{q.raw.skip_objects.length === 1 ? '' : 's'}</span>{/if}
          {#if /fail/i.test(q.status)}
            {#each failure(q.raw.error_message).slice(0, 2) as f}
              <span class="why" data-testid="why-failed">{f.text}{#if f.code && !f.text.includes(f.code)}{' '}<span class="code">Code {f.code}</span>{/if}</span>
            {/each}
          {/if}
          {#if canRequeue(q.raw) && again(q)}<span class="sub">It is in the queue again.</span>{/if}
          {#if q.unmatched}
            <span class="fwarn">Filament doesn't match on {q.unmatched}.
              {#if fromHub}<a data-needs="queue" href="/farm/jobs/{q.id}/filament" data-sveltekit-reload>Map filament</a>{:else}Load the right filament, or map it in the hub.{/if}
            </span>
          {/if}
        </span>
        <span>
          {#if isActive(q.status) || ended(q.status)}
            <span>{q.printer || ''}</span>
          {:else}
            <select data-needs="queue" class="input sel" value={q.printerId ?? ''} onchange={(e) => assign(q, e)} disabled={busyId === q.id}>
              <option value="">Unassigned (auto)</option>
              {#each printers as p}<option value={p.id}>{p.name}</option>{/each}
            </select>
            <span data-lacks="queue">{q.printer || 'Any compatible printer'}</span>
          {/if}
        </span>
        <span><span class="chip {tone(q.status)}">{statusText(String(q.status || '').replace(/^./, (c) => c.toUpperCase()))}</span></span>
        <span class="acts">
          {#if isPending(q.status)}
            <button data-needs="queue" class="ib" title={filtered ? 'Clear filter to reorder' : 'Move up'} onclick={() => move(i, -1)} disabled={busyId === q.id || i === 0 || filtered} aria-label="Move up"><Icon name="up" size={14} /></button>
            <button data-needs="queue" class="ib" title={filtered ? 'Clear filter to reorder' : 'Move down'} onclick={() => move(i, 1)} disabled={busyId === q.id || i === shownItems.length - 1 || filtered} aria-label="Move down"><Icon name="down" size={14} /></button>
            <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => (objectsOf = { q, again: false })} disabled={busyId === q.id} title="Leave some objects out">Objects</button>
            <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => act(q.id, () => api.queueStart(q.id), 'Print started.')} disabled={busyId === q.id}>Start</button>
          {/if}
          {#if isActive(q.status)}
            <button data-needs="control" class="btn btn-ghost btn-sm danger-text" onclick={() => act(q.id, () => api.queueStop(q.id), 'Stopped.')} disabled={busyId === q.id}>Stop</button>
          {/if}
          {#if canRequeue(q.raw) && confirmDel !== q.id && !again(q)}
            <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => requeue(q)} disabled={busyId === q.id} title="Print it again on the same printer">{wasPrinted(q.raw) ? 'Reprint' : 'Requeue'}</button>
            <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => elsewhereFor(q)} disabled={busyId === q.id}>Another printer</button>
            <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => (objectsOf = { q, again: true })} disabled={busyId === q.id} title="Print only some of its objects again">Some of it</button>
          {/if}
          {#if confirmDel === q.id}
            <button class="btn btn-danger btn-sm" onclick={() => act(q.id, () => api.queueDelete(q.id), 'Removed from queue.')} disabled={busyId === q.id}>Confirm</button>
            <button class="btn btn-ghost btn-sm" onclick={() => (confirmDel = null)}>Keep</button>
          {:else}
            <button data-needs="queue" class="ib" title="Remove" onclick={() => (confirmDel = q.id)} disabled={busyId === q.id} aria-label="Remove"><Icon name="x" size={14} /></button>
          {/if}
        </span>
      </div>
    {/each}
  </div>
  {#if printers.length === 0 && $can.owner}
    <p class="muted hint">No printers yet, items stay unassigned until you <a href="{basePath}/app/printers/add">add a printer</a>. The scheduler dispatches unassigned jobs to any compatible machine.</p>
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
  .rel ul { margin: 0 0 0.5rem 1.1rem; padding: 0; }
  .tiny { font-size: 0.78rem; }
    .filt { width: auto; }
  .flt-empty { display: flex; align-items: center; gap: 0.8rem; }
  .empty { text-align: center; padding: 40px; display: flex; flex-direction: column; align-items: center; }
  .empty .ic { width: 56px; height: 56px; border-radius: 16px; background: var(--ah-chip-live-bg); color: var(--ah-accent); display: grid; place-items: center; margin-bottom: 10px; }
  .empty p { max-width: 46ch; margin: 0.6rem auto 1.4rem; }
  .list { overflow: auto; min-height: 0; flex: 0 1 auto; padding: 4px 6px; }
  .row { display: grid; grid-template-columns: 34px minmax(0, 1fr) 200px 110px 264px; gap: 14px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--ah-row-line); }
  .row:last-child { border-bottom: none; }
  .row.busy { opacity: 0.55; }
  .head-row { position: sticky; top: 0; z-index: 1; background: var(--ah-table-head); font-size: 12px; font-weight: 600; color: var(--ah-text-2); border-radius: 12px 12px 0 0; }
  .ar { text-align: right; }
  .name { font-weight: 500; display: flex; flex-direction: column; gap: 0.15rem; }
  .name .sub { font-size: 12px; color: var(--ah-text-3); font-weight: 400; }
  .now { margin: 0 0 0.9rem; font-size: 0.92rem; }
  .again { display: flex; flex-direction: column; gap: 0.5rem; }
  .again .btn { width: 100%; justify-content: center; }
  .why { font-size: 12px; font-weight: 400; color: var(--ah-chip-bad-text); }
  .why .code { opacity: 0.75; }
  .fwarn { font-size: 12px; font-weight: 400; color: var(--ophq-accent); }
  .fwarn a { color: inherit; text-decoration: underline; font-weight: 600; }
  .sel { min-height: 34px; font-size: 13px; }
  .acts { display: flex; gap: 0.35rem; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .ib { background: var(--ah-glass); border: 1px solid var(--ah-field-line); color: var(--ah-text); border-radius: var(--ah-radius-btn-sm); width: 32px; height: 32px; cursor: pointer; display: inline-grid; place-items: center; }
  .ib:hover:not(:disabled) { border-color: var(--ophq-primary); color: var(--ophq-text); }
  .ib:disabled { opacity: 0.35; cursor: default; }
  .danger-text { color: var(--ophq-danger); }
  .hint { margin: 0; font-size: 13px; }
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
  @media (max-width: 780px) {
    .row { grid-template-columns: 24px 1fr 120px; row-gap: 0.5rem; }
    .row > :nth-child(4), .head-row > :nth-child(4) { display: none; }
    .acts { grid-column: 1 / -1; justify-content: flex-start; }
  }
</style>
