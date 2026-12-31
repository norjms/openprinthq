<script>
  import { base as basePath } from '#lib/base.js';
  import { settingsLink } from '#lib/settingsHome.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import SliceDialog from '#lib/components/SliceDialog.svelte';
  import GcodeViewer from '#lib/components/GcodeViewer.svelte';
  import FileDetails from '#lib/components/FileDetails.svelte';
  import FileSwap from '#lib/components/FileSwap.svelte';
  import { FILE_SORTS, fits, flatFolders, fmtTime, jobsFor, newest, rowsOf } from '#lib/fileTable.js';
  import { fmtWeight, nextOrder, readOrder, sortRows } from '#lib/queueTable.js';
  import { savedOrder, saveOrder } from '#lib/tableOrder.js';

  // title, description and tabs come from the page. hub is what the hub says about these files ({ in_models: { file id:
  // { model_id, code, name } | { quote } }, may: { make_model } }), or null without a hub; onchange asks it again.
  let { title = 'Files', description = '', tabs = null, hub = null, onchange = () => {} } = $props();

  let loading = $state(true);
  let error = $state(null);
  let files = $state([]);

  let folders = $state([]);
  let tags = $state([]);

  // ---- which files show ----
  const ownerOf = (f) => hub?.in_models?.[f.id] || null;
  let which = $state('all');       // all | slice | sliced
  let find = $state('');
  let folder = $state('');         // a folder's path
  let tagged = $state([]);         // tag ids, a file needs all of them
  let order = $state([]);          // [{ by, down }], empty: the newest first
  let view = $state('list');       // list | pictures
  let withModels = $state(false);  // files that belong to a model show too
  const COLUMNS = [['name', 'File'], ['tags', 'Tags'], ['printer', 'Made for'], ['time', 'Time', 'num'], ['grams', 'Filament', 'num'], ['size', 'Size', 'num'], ['prints', 'Printed', 'num'], ['at', 'Added']];
  const loose = $derived(files.filter((f) => !ownerOf(f)));
  const shown = $derived(sortRows((withModels ? files : loose).filter((f) => fits(f, { which, find, folder, tags: tagged })), order, FILE_SORTS, newest));
  const usedFolders = $derived(folders.filter((d) => files.some((f) => f.path === d.path || f.path.startsWith(d.path + ' / '))));
  const usedTags = $derived(tags.filter((t) => files.some((f) => f.tags.some((x) => x.id === t.id))));
  const sorted = (by) => order.find((o) => o.by === by);
  function setOrder(o) { order = o; saveOrder('files', o, !!hub); }
  const sortBy = (e, by) => setOrder(nextOrder(order, by, e.shiftKey));
  onMount(async () => {
    try { view = localStorage.getItem('ophq-files-view') === 'pictures' ? 'pictures' : 'list'; } catch { /* private window */ }
    order = readOrder(await savedOrder('files', !!hub), FILE_SORTS);
  });
  function show(v) { view = v; try { localStorage.setItem('ophq-files-view', v); } catch { /* private window */ } }
  function day(at) {
    const t = at ? new Date(/Z|[+-]\d\d:\d\d$/.test(at) ? at : at + 'Z') : null;
    if (!t || Number.isNaN(t.getTime())) return '';
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400e3);
    return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : t.toLocaleDateString();
  }

  // ---- a model from one or more loose files (the hub makes it) ----
  let picked = $state([]);         // file ids
  let making = $state(null);       // the ids being made into a model
  const chosen = $derived(files.filter((f) => picked.includes(f.id)));
  const allPicked = $derived(shown.length > 0 && shown.every((f) => picked.includes(f.id)));
  const canMake = $derived(!!hub?.may?.make_model && chosen.length > 0 && chosen.every((f) => !ownerOf(f)));

  // ---- a file's menu, and the dialogs behind it ----
  let menu = $state(null);         // { id, top | bottom, right }
  let box = $state(null);          // { is: 'details', files } | { is: 'swap', file }
  let newer = $state(null);        // { file, n }: an uploaded file that waiting jobs still have an older version of
  function openMenu(e, f) {
    if (menu?.id === f.id) return (menu = null);
    const r = e.currentTarget.getBoundingClientRect(), low = r.bottom > innerHeight - 260;
    menu = { id: f.id, right: innerWidth - r.right, ...(low ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) };
  }
  async function saved(text) { box = null; newer = null; picked = []; showToast('ok', text, false); await load(true); }
  async function makeModel(ids) {
    let name = null;
    if (ids.length > 1) {
      const first = files.find((f) => f.id === ids[0])?.name || '';
      name = prompt(`Name for the model made from these ${ids.length} files`, first.replace(/(\.gcode)?\.[a-z0-9]+$/i, '').replace(/[_+]+/g, ' ').trim());
      if (name === null) return;
    }
    making = ids;
    try {
      const r = await fetch('/api/farm/files/make-model', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ file_ids: ids, name }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : 'could not make the model');
      location.assign('/models/' + d.model_id);
    } catch (e) {
      making = null;
      showToast('err', e.message);
      onchange();
    }
  }

  // ---- preview (#17): thumbnail + 3MF plates + g-code toolpath ----
  let preview = $state(null);        // the file being previewed
  let previewTab = $state('image');  // 'image' | 'toolpath'
  let plates = $state(null);         // [{ index, name, has_thumbnail, filament_requirements? }]
  let platesLoading = $state(false);
  let curPlate = $state(0);
  let thumbBroken = $state(false);
  let full = $state(false);          // the preview fills the window

  async function openPreview(f) {
    preview = f; plates = null; curPlate = 0; thumbBroken = false; full = false;
    previewTab = f.queueable ? 'toolpath' : 'image';
    if (f.is3mf) {
      platesLoading = true;
      try {
        const r = await api.filePlates(f.id);
        const list = Array.isArray(r?.plates) ? r.plates : [];
        plates = list.length ? list : null;
      } catch { plates = null; }
      finally { platesLoading = false; }
    }
  }
  function closePreview() { preview = null; plates = null; full = false; }
  function turnPlate(by) { if (!plates || plates.length < 2) return; curPlate = (curPlate + by + plates.length) % plates.length; thumbBroken = false; }
  function onkey(e) {
    if (e.key === 'Escape') { if (menu) menu = null; else if (full) full = false; else if (preview) closePreview(); return; }
    if (!preview || previewTab !== 'image' || /^(input|textarea|select)$/i.test(e.target?.tagName || '')) return;
    if (e.key === 'ArrowRight') turnPlate(1); else if (e.key === 'ArrowLeft') turnPlate(-1);
  }
  const curPlateInfo = $derived(plates && plates[curPlate] ? plates[curPlate] : null);
  function fmtFilament(p) {
    const reqs = p?.filament_requirements || p?.filaments || [];
    if (!Array.isArray(reqs) || !reqs.length) return null;
    return reqs.map((r) => {
      const t = r.type || r.filament_type || '';
      const g = r.weight ?? r.grams ?? r.used_g ?? null;
      const col = r.color || r.colour || null;
      return { t, g, col };
    });
  }

  // ---- add to queue (existing sliced files) ----
  let toast = $state(null);       // { kind: 'ok'|'err', text, queue }
  let queuingId = $state(null);
  let toastTimer = null;
  function showToast(kind, text, queue = true) {
    toast = { kind, text, queue };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 6000);
  }
  async function addToQueue(f) {
    queuingId = f.id;
    try {
      const r = await api.addToQueue([f.id]);
      if (r?.errors?.length) showToast('err', r.errors[0].error || 'could not queue file');
      else showToast('ok', `“${f.name}” added to the print queue.`);
    } catch (e) {
      showToast('err', e.message || 'could not queue file');
    } finally {
      queuingId = null;
    }
  }
  function human(n) {
    if (!n && n !== 0) return '';
    const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return v.toFixed(v < 10 && i > 0 ? 1 : 0) + ' ' + u[i];
  }
  async function load(quiet = false) {
    if (quiet !== true) loading = true;
    error = null;
    try {
      const [list, tree, all] = await Promise.all([api.files(), api.fileFolders().catch(() => []), api.fileTags().catch(() => [])]);
      folders = flatFolders(tree); tags = Array.isArray(all) ? all : [];
      files = rowsOf(list, folders);
      picked = picked.filter((id) => files.some((f) => f.id === id));
    }
    catch (e) { error = e.status === 409 ? 'no-instance' : (e.message || 'engine unreachable'); }
    finally { loading = false; }
  }
  onMount(load);

  // ---- upload ----
  let uploading = $state(false);
  let upPct = $state(0);
  let upErr = $state(null);
  let fileInput;
  async function onUpload(e) {
    const list = [...(e.target.files || [])];
    if (!list.length) return;
    uploading = true; upErr = null;
    const before = new Set(files.map((f) => f.id));
    try { for (const f of list) await api.uploadFile(f, (p) => { upPct = p; }); }
    catch (x) { upErr = x.message || 'upload failed'; }
    finally { uploading = false; upPct = 0; e.target.value = ''; }
    await load(true); onchange();
    const queue = await api.queue().catch(() => []);
    for (const f of files.filter((x) => !before.has(x.id) && x.queueable)) {
      const n = jobsFor(f, queue).filter((x) => x.same).length;
      if (n) { newer = { file: f, n }; break; }
    }
  }

  // ---- batch print dialog (temperature-staggered) ----
  let batchFile = $state(null);
  let batchPrinters = $state([]);      // [{id,name,connected,state,circuit,sel}]
  let batchLoading = $state(false);
  let batchStagger = $state(true);
  let batchMaxPreheat = $state(1);
  let batchBusy = $state(false);
  let batchErr = $state(null);

  async function openBatch(f) {
    batchFile = f; batchErr = null; batchLoading = true; batchPrinters = [];
    try {
      const [pl, circ, checks] = await Promise.all([api.printers().catch(() => []), api.circuits().catch(() => ({})), api.queueCheck({ library_file_id: f.id }).catch(() => null)]);
      const arr = Array.isArray(pl) ? pl : (pl?.printers || pl?.items || []);
      const withState = await Promise.all(arr.map(async (p) => {
        const id = p.id ?? p.printer_id;
        let st = null; try { st = await api.printerStatus(id); } catch { /* offline */ }
        const connected = !!st?.connected;
        const state = (st?.state || (connected ? 'idle' : 'offline')).toString().toLowerCase();
        const busy = /print|run|pause/.test(state);
        // What only another file or another part of the printer would change: such a printer can't be picked.
        const no = (checks?.printers?.find((c) => c.printer_id === id)?.reasons || []).find((x) => !/^(busy|plate not cleared|offline|missing filament)/i.test(x)) || '';
        return { id, name: p.name || p.model || ('Printer ' + id), connected, state, busy, no,
                 circuit: circ[id] || '', sel: connected && !busy && !no };
      }));
      batchPrinters = withState;
    } catch (e) { batchErr = e.message || 'could not load printers'; }
    finally { batchLoading = false; }
  }
  function closeBatch() { batchFile = null; }
  const batchSelCount = $derived(batchPrinters.filter((p) => p.sel).length);

  async function doBatch() {
    const chosen = batchPrinters.filter((p) => p.sel);
    if (chosen.length === 0) { batchErr = 'Select at least one printer.'; return; }
    batchBusy = true; batchErr = null;
    try {
      const run = await api.batchStart({
        file_id: batchFile.id, file_name: batchFile.name,
        printers: chosen.map((p) => ({ id: p.id, name: p.name })),
        staggered: batchStagger,
        max_preheat: Math.max(1, Number(batchMaxPreheat) || 1)
      });
      const failed = (run?.steps || []).filter((s) => s.queueItemId == null);
      if (failed.length) {
        batchPrinters = batchPrinters.map((p) => ({ ...p, sel: false }));
        batchErr = `${chosen.length - failed.length} of ${chosen.length} printers got the job. ${failed.map((s) => `${s.printerName}: ${s.error || 'it was not taken'}`).join('. ')}`;
        return;
      }
      showToast('ok', batchStagger
        ? `Batch started on ${chosen.length} printer${chosen.length > 1 ? 's' : ''}, heat-up is staggered per circuit.`
        : `Batch sent to ${chosen.length} printer${chosen.length > 1 ? 's' : ''}.`);
      closeBatch();
    } catch (e) {
      batchErr = e.message || 'could not start batch';
    } finally { batchBusy = false; }
  }

  // ---- slice dialog (SliceDialog.svelte) ----
  let sliceFile = $state(null);
  function openSlice(f) { sliceFile = f; }
  function closeSlice() { sliceFile = null; }
  function sliced(r) {
    load();
    if (r?.queued) showToast('ok', 'Sliced and added to the print queue.');
    setTimeout(load, 4000);
    setTimeout(() => { if (sliceFile) closeSlice(); }, 1600);
  }
</script>


<PageHead {title} {description}>
  {#snippet actions()}
    <button class="btn" onclick={load}><Icon name="refresh" size={16} />Refresh</button>
    <input type="file" bind:this={fileInput} onchange={onUpload} multiple hidden accept=".3mf,.stl,.gcode,.bgcode,.gco,.g,.obj" />
    <button data-needs="queue" class="btn btn-primary" onclick={() => fileInput.click()} disabled={uploading}>
      <Icon name="upload" size={16} />{uploading ? (upPct > 0 && upPct < 100 ? `Uploading ${upPct}%` : 'Uploading') : hub ? 'Upload files' : 'Upload'}
    </button>
  {/snippet}
</PageHead>
{@render tabs?.(loading || error ? hub?.loose : loose.length)}
{#if upErr}<p class="uperr">{upErr}</p>{/if}
{#if toast}
  <div class="ah-banner {toast.kind === 'ok' ? 'ah-banner--live' : 'ah-banner--bad'}" role="status">
    <span>{toast.text}</span>
    {#if toast.kind === 'ok' && toast.queue}<a href="{basePath}/app/queue" class="tlink">View queue</a>{/if}
  </div>
{/if}

{#if newer}
  <div class="ah-banner" role="status">
    <span>{newer.n === 1 ? 'A waiting job has' : `${newer.n} waiting jobs have`} what looks like an older version of “{newer.file.name}”.</span>
    <button data-needs="queue" class="btn btn-primary btn-sm" onclick={() => (box = { is: 'swap', file: newer.file })}>Print the new one instead</button>
    <button class="btn btn-ghost btn-sm" onclick={() => (newer = null)}>Leave them</button>
  </div>
{/if}

{#if loading}
  <div class="card card-pad muted">Loading library</div>
{:else if error === 'no-instance'}
  <div class="card card-pad"><p class="muted">Provision your instance from the <a href="{basePath}/app">overview</a> first.</p></div>
{:else if error}
  <EngineError {error} onretry={load} />
{:else if files.length === 0}
  <div class="card card-pad empty">
    <div class="ic"><Icon name="folder" size={28} /></div>
    <h3>No files yet</h3>
    <p class="muted">Upload 3MF, STL or G-code to your private library, they'll be sliceable and printable across your fleet.</p>
  </div>
{:else}
  <div class="bar">
    <div class="ah-seg" role="group" aria-label="Which files">
      {#each [['all', 'All'], ['slice', 'To slice'], ['sliced', 'Sliced']] as [v, l]}
        <button type="button" aria-pressed={which === v} onclick={() => (which = v)}>{l}</button>
      {/each}
    </div>
    <input class="input" type="search" placeholder="Search name, folder, tag or printer" aria-label="Search files" bind:value={find} />
    {#if usedFolders.length}
      <select class="input narrow" bind:value={folder} aria-label="Folder"><option value="">All folders</option>{#each usedFolders as d (d.id)}<option value={d.path}>{d.path}</option>{/each}</select>
    {/if}
    {#if files.length > loose.length}
      <label class="q-opt"><input type="checkbox" bind:checked={withModels} />Files of my models ({files.length - loose.length})</label>
    {/if}
    <div class="ah-seg views" role="group" aria-label="Show as">
      {#each [['list', 'List'], ['pictures', 'Pictures']] as [v, l]}<button type="button" aria-pressed={view === v} onclick={() => show(v)}>{l}</button>{/each}
    </div>
  </div>
  {#if usedTags.length}
    <div class="tagbar" role="group" aria-label="Tags">
      {#each usedTags as t (t.id)}<button type="button" class="tag" aria-pressed={tagged.includes(t.id)} onclick={() => (tagged = tagged.includes(t.id) ? tagged.filter((x) => x !== t.id) : [...tagged, t.id])}>{t.name}</button>{/each}
    </div>
  {/if}
  {#if picked.length}
    <div class="ah-banner" data-testid="picked">
      <span>{picked.length} selected</span>
      <button data-needs="queue" class="btn btn-sm" onclick={() => (box = { is: 'details', files: chosen })}>{picked.length > 1 ? 'Tags and folder' : 'Notes and tags'}</button>
      {#if canMake}<button class="btn btn-sm" disabled={!!making} onclick={() => makeModel(shown.filter((f) => picked.includes(f.id)).map((f) => f.id))}>
        {making ? 'Making the model' : picked.length > 1 ? `Make one model from ${picked.length} files` : 'Make it a model'}</button>{/if}
      <button class="btn btn-ghost btn-sm" onclick={() => (picked = [])}>Clear</button>
    </div>
  {/if}
  {#if !shown.length}
    <div class="card card-pad empty"><h3>{files.length && !loose.length && !withModels ? 'No loose files' : 'Nothing matches that'}</h3>
      <p class="muted">{files.length && !loose.length && !withModels ? 'Every file here belongs to a model. Files you upload show up here until you make them a model.' : 'Try another word, or show all files.'}</p></div>
  {/if}
  {#if shown.length && view === 'list'}
    <div class="card list">
      <div class="row head">
        <input type="checkbox" checked={allPicked} onchange={() => (picked = allPicked ? [] : shown.map((f) => f.id))} aria-label="Select all shown" />
        {#each COLUMNS as [by, label, cls] (by)}
          <button class={['th', cls]} data-col={by} onclick={(e) => sortBy(e, by)} title="Sort by this. Hold Shift to add it to the sorting." aria-label="{label}{sorted(by) ? (sorted(by).down ? ', sorted down' : ', sorted up') : ''}">
            {label}{#if sorted(by)}<Icon name={sorted(by).down ? 'down' : 'up'} size={12} />{#if order.length > 1}<sup>{order.indexOf(sorted(by)) + 1}</sup>{/if}{/if}</button>
        {/each}
        <span></span>
      </div>
      {#each shown as f (f.id)}
        <div class={['row', { picked: picked.includes(f.id) }]} role="group" aria-label={f.name}>
          <input type="checkbox" value={f.id} bind:group={picked} aria-label="Select {f.name}" />
          <span class="file">
            <button class="mini" onclick={() => openPreview(f)} aria-label="Preview {f.name}"><img src={api.fileThumbUrl(f.id)} alt="" loading="lazy" onerror={(e) => (e.currentTarget.style.display = 'none')} /><span class="mono">{f.kind}</span></button>
            <span class="what"><button class="open" onclick={() => openPreview(f)}>{f.name}</button>
              {#if f.path || f.notes || ownerOf(f)}<small>{#if f.path}<button class="open" onclick={() => (folder = f.path)} title="Show this folder">{f.path}</button>{/if}{@render owner(f)}{#if f.notes}<button class="open note" onclick={() => (box = { is: 'details', files: [f] })}>Has a note</button>{/if}</small>{/if}</span>
          </span>
          <span class="tags">{#each f.tags as t (t.id)}<button class="tag" onclick={() => (tagged = [t.id])}>{t.name}</button>{/each}</span>
          <span>{f.printer}</span>
          <span class="num">{fmtTime(f.time)}</span>
          <span class="num">{fmtWeight(f.grams)}</span>
          <span class="num">{human(f.size)}</span>
          <span class="num">{f.prints ? `${f.prints} ×` : ''}</span>
          <span>{day(f.at)}</span>
          <span class="acts">{@render acts(f)}</span>
        </div>
      {/each}
    </div>
  {:else if shown.length}
    <div class="grid files">
      {#each shown as f (f.id)}
        <div class={['card card-pad pic', { picked: picked.includes(f.id) }]} role="group" aria-label={f.name}>
          <label class="pickbox"><input type="checkbox" value={f.id} bind:group={picked} aria-label="Select {f.name}" /></label>
          <button class="thumb" onclick={() => openPreview(f)} title="Preview">
            <img src={api.fileThumbUrl(f.id)} alt="" loading="lazy" onerror={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextElementSibling.style.display = 'grid'; }} />
            <span class="thumb-fallback"><span class="tk mono">{f.kind}</span></span>
          </button>
          <div class="fname">{f.name}</div>
          <div class="muted sz info"><span>{[f.queueable && f.is3mf ? 'Sliced 3MF' : f.kind, fmtTime(f.time) || human(f.size)].filter(Boolean).join(' · ')}</span><span>{day(f.at)}</span></div>
          {#if f.path || ownerOf(f)}<small>{f.path}{@render owner(f)}</small>{/if}
          {#if f.tags.length}<span class="tags">{#each f.tags as t (t.id)}<button class="tag" onclick={() => (tagged = [t.id])}>{t.name}</button>{/each}</span>{/if}
          <div class="foot">{@render acts(f)}</div>
        </div>
      {/each}
    </div>
  {/if}
{/if}

{#snippet owner(f)}{let o = $derived(ownerOf(f))}{#if o?.model_id}<a href="/models/{o.model_id}" data-sveltekit-reload title={o.name}>{o.code} {o.name}</a>{:else if o?.quote}<a href="/quotes" data-sveltekit-reload>Quote {o.quote}</a>{/if}{/snippet}

{#snippet acts(f)}
  {#if f.sliceable}<button data-needs="queue" class="btn btn-sm" onclick={() => openSlice(f)}>Slice</button>
  {:else if f.queueable}<button data-needs="queue" class="btn btn-sm" onclick={() => addToQueue(f)} disabled={queuingId === f.id}>{queuingId === f.id ? 'Adding' : 'Add to queue'}</button>{/if}
  <button class="ib" onclick={(e) => openMenu(e, f)} aria-label="More for {f.name}" aria-haspopup="menu" aria-expanded={menu?.id === f.id}><Icon name="dots" size={14} /></button>
{/snippet}

{#if menu}
  {let f = $derived(files.find((x) => x.id === menu?.id))}
  <div class="menuback" role="presentation" onclick={() => (menu = null)}></div>
  {#if f}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="menu" role="menu" tabindex="-1" onclick={() => (menu = null)} style="right:{menu.right}px;{menu.top != null ? `top:${menu.top}px` : `bottom:${menu.bottom}px`}">
      <button role="menuitem" onclick={() => openPreview(f)}>Preview</button>
      <button data-needs="queue" role="menuitem" onclick={() => (box = { is: 'details', files: [f] })}>Notes, tags and folder</button>
      {#if f.queueable}
        <button data-needs="queue" role="menuitem" onclick={() => openBatch(f)}>Print on several printers</button>
        <button data-needs="queue" role="menuitem" onclick={() => (box = { is: 'swap', file: f })}>Use it for waiting jobs</button>
      {/if}
      {#if hub?.may?.make_model && !ownerOf(f)}<button role="menuitem" onclick={() => makeModel([f.id])}>Make it a model</button>{/if}
      {#if f.link}<a role="menuitem" href={f.link} target="_blank" rel="noopener noreferrer">Open its link</a>{/if}
      <a role="menuitem" href={api.fileDownloadUrl(f.id)} download={f.name}>Download</a>
    </div>
  {/if}
{/if}

{#if box?.is === 'details'}
  <FileDetails files={box.files} {folders} {tags} onclose={() => (box = null)} ondone={saved} />
{:else if box?.is === 'swap'}
  <FileSwap file={box.file} onclose={() => (box = null)} ondone={saved} />
{/if}

<svelte:window onkeydown={onkey} />

{#if preview}
  <div class={['overlay', { full }]} role="presentation" onclick={closePreview}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="dialog card preview-dialog" role="dialog" aria-label="Preview of {preview.name}" tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <div class="dhead">
        <div><span class="eyebrow">Preview</span><h3>{preview.name}</h3></div>
        <span class="flex gap"><button class="btn btn-ghost btn-sm" onclick={() => (full = !full)} aria-pressed={full}><Icon name="expand" size={16} />{full ? 'Smaller' : 'Full screen'}</button>
          <button class="btn btn-ghost btn-sm" onclick={closePreview} aria-label="Close"><Icon name="x" size={16} /></button></span>
      </div>

      {#if preview.queueable}
        <div class="tabs">
          <button class={['tab', { on: previewTab === 'toolpath' }]} onclick={() => (previewTab = 'toolpath')}>Toolpath</button>
          <button class={['tab', { on: previewTab === 'image' }]} onclick={() => (previewTab = 'image')}>Image</button>
        </div>
      {/if}

      {#if previewTab === 'toolpath' && preview.queueable}
        {#key preview.id}<GcodeViewer fileId={preview.id} name={preview.name} />{/key}
      {:else}
        <div class="pv-stage">
          {#if !thumbBroken}
            <img class="pv-img" src={curPlateInfo && curPlateInfo.has_thumbnail ? api.filePlateThumbUrl(preview.id, curPlateInfo.index) : api.fileThumbUrl(preview.id)}
                 alt={preview.name} onerror={() => (thumbBroken = true)} />
          {:else}
            <div class="pv-none"><span class="tk mono">{preview.kind}</span><p class="muted">No preview image available.</p></div>
          {/if}
        </div>

        {#if platesLoading}
          <p class="muted hint">Reading plates</p>
        {:else if plates && plates.length > 1}
          <div class="plates">
            {#each plates as pl, i (pl.index)}
              <button class={['plate', { on: i === curPlate }]} onclick={() => { curPlate = i; thumbBroken = false; }}>
                {#if pl.has_thumbnail}<img src={api.filePlateThumbUrl(preview.id, pl.index)} alt="" loading="lazy" />{:else}<span class="mono">{pl.index}</span>{/if}
                <span class="pl-n mono">Plate {pl.index}</span>
              </button>
            {/each}
          </div>
        {/if}

        {#if curPlateInfo && fmtFilament(curPlateInfo)}
          <div class="fil-req">
            <span class="evh">Filament</span>
            <div class="fil-list">
              {#each fmtFilament(curPlateInfo) as fr}
                <span class="fchip">{#if fr.col}<span class="sw" style="background:{fr.col}"></span>{/if}{fr.t || 'filament'}{#if fr.g} · {Math.round(fr.g)} g{/if}</span>
              {/each}
            </div>
          </div>
        {/if}
      {/if}

      <div class="flex gap dactions">
        {#if hub?.may?.make_model && !ownerOf(preview)}
          <button class="btn" disabled={!!making} onclick={() => { const f = preview; closePreview(); makeModel([f.id]); }}><Icon name="cube" size={15} />Make it a model</button>
        {/if}
        {#if preview.sliceable}
          <button data-needs="queue" class="btn btn-primary" onclick={() => { const f = preview; closePreview(); openSlice(f); }}><Icon name="layers" size={15} />Slice</button>
        {:else if preview.queueable}
          <button data-needs="queue" class="btn btn-primary" onclick={() => { const f = preview; addToQueue(f); }} disabled={queuingId === preview.id}>{queuingId === preview.id ? 'Queuing' : 'Add to queue'}</button>
          <button data-needs="queue" class="btn btn-ghost" onclick={() => { const f = preview; closePreview(); openBatch(f); }}>Several printers</button>
        {/if}
        <button data-needs="queue" class="btn btn-ghost" onclick={() => { const f = preview; closePreview(); box = { is: 'details', files: [f] }; }}>Notes and tags</button>
        <a class="btn btn-ghost" href={api.fileDownloadUrl(preview.id)} download={preview.filename || preview.name || true}>Download</a>
        <button class="btn btn-ghost" onclick={closePreview}>Close</button>
      </div>
    </div>
  </div>
{/if}

{#if batchFile}
  <div class="overlay" role="presentation" onclick={closeBatch}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="dialog card" role="dialog" tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <div class="dhead">
        <div><span class="eyebrow">Batch print</span><h3>Print “{batchFile.name}” on multiple printers</h3></div>
        <button class="btn btn-ghost btn-sm" onclick={closeBatch} aria-label="Close"><Icon name="x" size={16} /></button>
      </div>
      {#if batchLoading}
        <p class="muted">Loading printers</p>
      {:else if batchPrinters.length === 0}
        <p class="muted">No printers found. <a href="{basePath}/app/printers/add">Add a printer</a> first.</p>
      {:else}
        <div class="plist">
          {#each batchPrinters as p (p.id)}
            <label class={['prow', { off: !p.connected || p.no }]}>
              <input type="checkbox" bind:checked={p.sel} disabled={!p.connected || p.busy || !!p.no} />
              <span class="pn">{p.name}{#if p.no}<span class="muted no">{p.no}</span>{/if}</span>
              {#if p.circuit}<span class="cchip mono">{p.circuit}</span>{:else}<span class="cchip none mono">no circuit</span>{/if}
              <span class="pst mono {p.busy ? 'busy' : p.connected ? 'ok' : 'off'}">{p.busy ? p.state : p.connected ? 'idle' : 'offline'}</span>
            </label>
          {/each}
        </div>

        <label class="q-opt tog">
          <input type="checkbox" bind:checked={batchStagger} disabled={batchBusy} />
          <span><b>Temperature-staggered start</b>, wait for each printer's bed &amp; chamber to reach target before starting the next on the same circuit.</span>
        </label>

        {#if batchStagger}
          <div class="preheat">
            <label for="mp">Max printers preheating at once <span class="muted">(per circuit)</span></label>
            <input id="mp" class="input mp-in" type="number" min="1" max="20" bind:value={batchMaxPreheat} disabled={batchBusy} />
          </div>
          <p class="muted hint">Printers on different circuits preheat in parallel. Set circuits in <a href={settingsLink(basePath, 'printing', 'power-circuits')}>Settings, Power circuits</a>. You can override the wait any time from the <a href="{basePath}/app/queue">queue</a>.</p>
        {:else}
          <p class="muted hint">All selected printers will start at once (no heat-up staggering).</p>
        {/if}

        {#if batchErr}<p class="err">{batchErr}</p>{/if}
        <div class="flex gap dactions">
          <button class="btn btn-primary" onclick={doBatch} disabled={batchBusy || batchSelCount === 0}>
            {batchBusy ? 'Starting' : `Start batch (${batchSelCount})`}
          </button>
          <button class="btn btn-ghost" onclick={closeBatch} disabled={batchBusy}>Cancel</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if sliceFile}
  <SliceDialog file={sliceFile} onclose={closeSlice} ondone={sliced} />
{/if}

<style>
  .uperr { color: var(--ophq-danger); font-size: 0.88rem; margin: -0.8rem 0 1rem; }
  .empty { text-align: center; padding: 2.6rem; }
  .empty .ic { font-size: 1.8rem; margin-bottom: 0.3rem; }
  .empty p { max-width: 48ch; margin: 0.6rem auto 0; }
  .files { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
  .pic { position: relative; display: flex; flex-direction: column; gap: 0.4rem; padding: 0.7rem; }
  .kind { font-size: 0.72rem; color: var(--ophq-primary-2); }
  .fname { font-weight: 500; word-break: break-word; font-size: 0.92rem; }

  /* preview thumbnail on each card */
  .thumb { position: relative; width: 100%; aspect-ratio: 1/1; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-bg-2); padding: 0; overflow: hidden; cursor: pointer; display: block; }
  .thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .thumb-fallback { position: absolute; inset: 0; display: none; place-items: center; }
  .tk { font-size: 0.85rem; color: var(--ophq-primary-2); letter-spacing: 0.04em; }

  /* preview modal */
  .preview-dialog { max-width: 560px; }
  .tabs { display: flex; gap: 0.3rem; margin-bottom: 0.8rem; }
  .tab { padding: 0.35rem 0.8rem; font-size: 0.82rem; border: 1px solid var(--ophq-border); background: var(--ophq-surface); color: var(--ophq-text-2); border-radius: 999px; cursor: pointer; }
  .tab.on { background: var(--ophq-primary-dim); color: var(--ophq-primary-2); border-color: transparent; }
  .pv-stage { width: 100%; aspect-ratio: 4/3; background: radial-gradient(circle at 50% 40%, #0f1622, #070b11); border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); display: grid; place-items: center; overflow: hidden; }
  .pv-img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .pv-none { display: grid; place-items: center; gap: 0.5rem; text-align: center; }
  .pv-none .tk { font-size: 1.4rem; }
  .plates { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.7rem; }
  .plate { display: flex; flex-direction: column; align-items: center; gap: 0.2rem; padding: 0.25rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); cursor: pointer; width: 64px; }
  .plate.on { border-color: var(--ophq-primary); box-shadow: 0 0 0 1px var(--ophq-primary); }
  .plate img { width: 48px; height: 48px; object-fit: contain; }
  .pl-n { font-size: 0.64rem; color: var(--ophq-text-2); }
  .fil-req { margin-top: 0.8rem; }
  .evh { display: block; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin-bottom: 0.35rem; }
  .fil-list { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .fchip { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.78rem; padding: 0.2rem 0.5rem; border: 1px solid var(--ophq-border); border-radius: 999px; color: var(--ophq-text-2); }
  .sw { width: 0.7rem; height: 0.7rem; border-radius: 50%; border: 1px solid rgba(255,255,255,0.25); display: inline-block; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; flex: none; }
  .bar .input { width: 270px; } .bar .narrow { width: auto; max-width: 240px; }
  .bar .views { margin-left: auto; }
  .picked { background: var(--ah-glass); } .pic.picked { box-shadow: 0 0 0 1px var(--ah-accent) inset; }
  .tagbar, .tags { display: flex; flex-wrap: wrap; gap: 6px; flex: none; }
  .tag { all: unset; cursor: pointer; padding: 2px 9px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); border-radius: 999px; background: var(--ah-glass); color: var(--ah-text-2); }
  .tag:hover { color: var(--ah-text); } .tag:focus-visible { box-shadow: var(--ah-focus); } .tag[aria-pressed='true'] { background: var(--ah-selected); color: var(--ah-text-on-selected); }
  .list { overflow: auto; padding: 4px 6px 6px; flex: 1 1 auto; min-height: 240px; }
  .row { display: grid; grid-template-columns: 22px minmax(230px, 2.4fr) minmax(90px, 1fr) 84px 88px 72px 70px 62px 84px 154px; gap: 12px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--ah-row-line); font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .row:last-child { border-bottom: 0; }
  .head { position: sticky; top: -4px; z-index: 2; background: var(--ah-solid-panel); font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); border-radius: 10px 10px 0 0; }
  .th { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 0.25rem; }
  .th:hover { color: var(--ah-text); } .th:focus-visible { box-shadow: var(--ah-focus); border-radius: 4px; }
  .num { text-align: right; justify-content: flex-end; font-variant-numeric: tabular-nums; }
  .file { display: flex; align-items: center; gap: 12px; min-width: 0; } .what { min-width: 0; overflow-wrap: anywhere; font-weight: 500; }
  .mini { all: unset; cursor: pointer; position: relative; flex: none; width: 44px; height: 44px; border-radius: 8px; overflow: hidden; background: var(--ah-glass); display: grid; place-items: center; font-size: calc(10px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .mini:focus-visible { box-shadow: var(--ah-focus); } .mini img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: var(--ah-solid-panel); }
  .open { all: unset; cursor: pointer; } .open:hover { text-decoration: underline; } .open:focus-visible { box-shadow: var(--ah-focus); border-radius: 4px; }
  small { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 400; color: var(--ah-text-2); } small a { color: inherit; }
  .acts { display: flex; justify-content: flex-end; gap: 5px; }
  .ib { all: unset; box-sizing: border-box; cursor: pointer; display: grid; place-items: center; width: 32px; height: 32px; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  .ib:hover { background: var(--ah-glass); } .ib:focus-visible { box-shadow: var(--ah-focus); }
  .menuback { position: fixed; inset: 0; z-index: 39; }
  .menu { position: fixed; z-index: 40; min-width: 210px; padding: 6px; display: flex; flex-direction: column; background: var(--ah-solid-panel); border: 1px solid var(--ah-field-line); border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,0.35); }
  .menu > * { all: unset; cursor: pointer; padding: 8px 10px; border-radius: 8px; font-size: calc(13.5px * var(--ophq-text-scale, 1)); } .menu > :hover, .menu > :focus-visible { background: var(--ah-glass); }
  /* the preview over the whole window: the picture takes what the rest leaves */
  .overlay.full { padding: 0; } .full .preview-dialog { max-width: none; height: 100%; max-height: none; border-radius: 0; display: flex; flex-direction: column; }
  .full .pv-stage { position: relative; flex: 1 1 0; min-height: 0; aspect-ratio: auto; } .full .pv-img { position: absolute; inset: 0; width: 100%; height: 100%; }
  .full :global(.gv) { flex: 1 1 0; min-height: 0; } .full :global(.canvas-wrap) { flex: 1 1 0; min-height: 0; aspect-ratio: auto; }
  @media (max-width: 1240px) { .row { grid-template-columns: 22px minmax(200px, 2.2fr) minmax(80px, 1fr) 84px 72px 84px 154px; } .row > :nth-child(6), .row > :nth-child(7), .row > :nth-child(8) { display: none; } }
  @media (max-width: 780px) {
    .bar .input { width: 100%; max-width: none; }
    .row { grid-template-columns: 22px 1fr auto; row-gap: 0.4rem; } .row:not(.head) > :nth-child(n + 3):not(.acts) { grid-column: 2; justify-self: start; } .row:not(.head) > .acts { grid-row: 1; grid-column: 3; }
    .head { display: flex; flex-wrap: wrap; }
  }
  .pickbox { position: absolute; top: 1rem; left: 1rem; z-index: 2; line-height: 0; padding: 4px; border: 1px solid var(--ah-panel-line); border-radius: 8px; background: var(--ah-solid-panel); }
  .pickbox input { accent-color: var(--ah-accent); }
  .info { display: flex; justify-content: space-between; gap: 8px; }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: auto; padding-top: 0.5rem; }
  .sz { font-size: 0.8rem; }

  .plist { display: flex; flex-direction: column; gap: 0.35rem; max-height: 260px; overflow-y: auto; margin-bottom: 0.4rem; }
  .prow { display: flex; align-items: center; gap: 0.6rem; padding: 0.45rem 0.6rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); cursor: pointer; }
  .prow.off { opacity: 0.55; cursor: default; }
  .prow input { width: auto; accent-color: var(--ophq-primary); }
  .prow .pn { flex: 1; font-size: 0.9rem; }
  .prow .no { display: block; font-size: 0.8rem; }
  .cchip { font-size: 0.72rem; padding: 0.1rem 0.4rem; border-radius: 999px; border: 1px solid var(--ophq-border); color: var(--ophq-text-2); background: var(--ophq-bg-2); }
  .cchip.none { opacity: 0.6; }
  .pst { font-size: 0.72rem; }
  .pst.ok { color: var(--ophq-success); }
  .pst.busy { color: var(--ophq-primary-2); }
  .pst.off { color: var(--ophq-muted); }
  .tog { align-items: flex-start; }
  .tog span { line-height: 1.45; }
  .preheat { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin: 0.8rem 0 0.2rem; font-size: 0.9rem; }
  .preheat label { color: var(--ophq-text-2); }
  .mp-in { max-width: 90px; }

  .overlay { position: fixed; inset: 0; background: rgba(5,8,12,0.66); backdrop-filter: blur(3px); display: grid; place-items: center; z-index: 100; padding: 1.5rem; }
  .dialog { width: 100%; max-width: 460px; padding: 1.5rem; box-shadow: var(--shadow-glow); }
  .dhead { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem; }
  .dhead h3 { margin: 0.2rem 0 0; font-size: 1.1rem; word-break: break-word; }
  .dactions { margin-top: 1.2rem; }
  .hint { font-size: 0.8rem; margin: 0.2rem 0 0; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; }

  .q-opt { display: flex; align-items: center; gap: 0.5rem; margin: 0.6rem 0 0.2rem; font-size: 0.9rem; color: var(--ophq-text-2); cursor: pointer; }
  .q-opt input { width: auto; accent-color: var(--ophq-primary); }
</style>
