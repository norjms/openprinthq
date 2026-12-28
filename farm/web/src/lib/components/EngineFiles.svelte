<script>
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import SliceDialog from '#lib/components/SliceDialog.svelte';
  import GcodeViewer from '#lib/components/GcodeViewer.svelte';

  // title, description and tabs come from the page. hub is what the hub says about these files ({ in_models: { file id:
  // { model_id, code, name } | { quote } }, may: { make_model } }), or null without a hub; onchange asks it again.
  let { title = 'Files', description = '', tabs = null, hub = null, onchange = () => {} } = $props();

  let loading = $state(true);
  let error = $state(null);
  let files = $state([]);

  const SLICEABLE = new Set(['STL', '3MF', 'OBJ']);

  function norm(d) {
    const arr = Array.isArray(d) ? d : (d?.files || d?.items || d?.results || []);
    return arr.map((f) => {
      const name = f.name ?? f.filename ?? f.display_name ?? 'file';
      const lower = name.toLowerCase();
      const kind = (name.split('.').pop() || '').toUpperCase();
      // Already-sliced output ends in .gcode or .gcode.3mf, printable, not sliceable.
      const queueable = /\.gcode(\.3mf)?$/.test(lower);
      const sliceable = SLICEABLE.has(kind) && !lower.includes('.gcode.') && !queueable;
      const is3mf = lower.endsWith('.3mf');
      return { id: f.id ?? f.file_id, name, size: f.size ?? f.file_size ?? null, kind, sliceable, queueable, is3mf, at: f.created_at || null };
    });
  }

  // ---- which files show ----
  const ownerOf = (f) => hub?.in_models?.[f.id] || null;
  let which = $state('all');       // all | slice | sliced
  let sort = $state('recent');     // recent | name | size
  let find = $state('');
  let withModels = $state(false);  // files that belong to a model show too
  const loose = $derived(files.filter((f) => !ownerOf(f)));
  const shown = $derived.by(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (withModels ? files : loose).filter((f) => (which === 'all' || (which === 'slice' ? f.sliceable : f.queueable)) &&
      words.every((w) => f.name.toLowerCase().includes(w)));
    if (sort === 'name') return list.toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (sort === 'size') return list.toSorted((a, b) => (b.size || 0) - (a.size || 0));
    return list.toSorted((a, b) => String(b.at || '').localeCompare(String(a.at || '')) || b.id - a.id);
  });
  function day(at) {
    const t = at ? new Date(/Z|[+-]\d\d:\d\d$/.test(at) ? at : at + 'Z') : null;
    if (!t || Number.isNaN(t.getTime())) return '';
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400e3);
    return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : t.toLocaleDateString();
  }

  // ---- a model from one or more loose files (the hub makes it) ----
  let selecting = $state(false);
  let picked = $state(new Set());
  let making = $state(null);       // the ids being made into a model
  function pick(f) { const s = new Set(picked); s.has(f.id) ? s.delete(f.id) : s.add(f.id); picked = s; }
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

  async function openPreview(f) {
    preview = f; plates = null; curPlate = 0; thumbBroken = false;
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
  function closePreview() { preview = null; plates = null; }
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
  let toast = $state(null);       // { kind: 'ok'|'err', text }
  let queuingId = $state(null);
  let toastTimer = null;
  function showToast(kind, text) {
    toast = { kind, text };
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
  async function load() {
    loading = true; error = null;
    try { files = norm(await api.files()); }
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
    try { for (const f of list) await api.uploadFile(f, (p) => { upPct = p; }); }
    catch (x) { upErr = x.message || 'upload failed'; }
    finally { uploading = false; upPct = 0; e.target.value = ''; }
    await load(); onchange();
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
      const [pl, circ] = await Promise.all([api.printers().catch(() => []), api.circuits().catch(() => ({}))]);
      const arr = Array.isArray(pl) ? pl : (pl?.printers || pl?.items || []);
      const withState = await Promise.all(arr.map(async (p) => {
        const id = p.id ?? p.printer_id;
        let st = null; try { st = await api.printerStatus(id); } catch { /* offline */ }
        const connected = !!st?.connected;
        const state = (st?.state || (connected ? 'idle' : 'offline')).toString().toLowerCase();
        const busy = /print|run|pause/.test(state);
        return { id, name: p.name || p.model || ('Printer ' + id), connected, state, busy,
                 circuit: circ[id] || '', sel: connected && !busy };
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
      await api.batchStart({
        file_id: batchFile.id, file_name: batchFile.name,
        printers: chosen.map((p) => ({ id: p.id, name: p.name })),
        staggered: batchStagger,
        max_preheat: Math.max(1, Number(batchMaxPreheat) || 1)
      });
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
    <input type="file" bind:this={fileInput} onchange={onUpload} multiple hidden accept=".3mf,.stl,.gcode,.gco,.obj" />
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
    {#if toast.kind === 'ok'}<a href="{basePath}/app/queue" class="tlink">View queue</a>{/if}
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
    <input class="input" type="search" placeholder="Search files" aria-label="Search files" bind:value={find} />
    {#if files.length > loose.length}
      <label class="q-opt"><input type="checkbox" bind:checked={withModels} />Show files of my models ({files.length - loose.length})</label>
    {/if}
    <div class="ah-seg sorts" role="group" aria-label="Sort">
      {#each [['recent', 'Recently added'], ['name', 'Name'], ['size', 'Size']] as [v, l]}
        <button type="button" aria-pressed={sort === v} onclick={() => (sort = v)}>{l}</button>
      {/each}
    </div>
    {#if hub?.may?.make_model}
      <button class="btn btn-sm" onclick={() => { selecting = !selecting; picked = new Set(); }}>{selecting ? 'Cancel' : 'Select'}</button>
    {/if}
  </div>
  {#if selecting}
    <div class="ah-banner">
      <span>{picked.size ? `${picked.size} selected` : 'Pick the files that belong together, such as the parts of one product.'}</span>
      <button class="btn btn-primary btn-sm" disabled={!picked.size || !!making} onclick={() => makeModel(shown.filter((f) => picked.has(f.id)).map((f) => f.id))}>
        {making ? 'Making the model' : picked.size > 1 ? `Make one model from ${picked.size} files` : 'Make it a model'}</button>
    </div>
  {/if}
  {#if !shown.length}
    <div class="card card-pad empty"><h3>{files.length && !loose.length && !withModels ? 'No loose files' : 'Nothing matches that'}</h3>
      <p class="muted">{files.length && !loose.length && !withModels ? 'Every file here belongs to a model. Files you upload show up here until you make them a model.' : 'Try another word, or show all files.'}</p></div>
  {/if}
  <div class="grid files">
    {#each shown as f (f.id)}
      {@const owner = ownerOf(f)}
      <div class="card card-pad file" class:picked={picked.has(f.id)}>
        {#if selecting && !owner}
          <label class="pickbox"><input type="checkbox" checked={picked.has(f.id)} onchange={() => pick(f)} aria-label="Select {f.name}" /></label>
        {/if}
        <button class="thumb" onclick={() => (selecting && !owner ? pick(f) : openPreview(f))} title={selecting && !owner ? 'Select' : 'Preview'}>
          <img src={api.fileThumbUrl(f.id)} alt="" loading="lazy" onerror={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextElementSibling.style.display = 'grid'; }} />
          <span class="thumb-fallback"><span class="tk mono">{f.kind}</span></span>
          <span class="peek mono">preview</span>
        </button>
        <div class="fname">{f.name}</div>
        <div class="muted sz info"><span>{f.queueable && f.is3mf ? 'Sliced 3MF' : f.kind}{f.size ? ` · ${human(f.size)}` : ''}</span><span>{day(f.at)}</span></div>
        {#if owner?.model_id}<a class="chip" href="/models/{owner.model_id}" data-sveltekit-reload title={owner.name}>{owner.code} {owner.name}</a>
        {:else if owner?.quote}<a class="chip" href="/quotes" data-sveltekit-reload>Quote {owner.quote}</a>{/if}
        <div class="foot">
          {#if hub?.may?.make_model && !owner && !selecting}
            <button class="btn btn-primary btn-sm slicebtn" disabled={!!making} onclick={() => makeModel([f.id])}>{making?.[0] === f.id ? 'Making it' : 'Make it a model'}</button>
          {/if}
          {#if f.sliceable}
            <button data-needs="queue" class="btn btn-ghost btn-sm slicebtn" onclick={() => openSlice(f)}><Icon name="layers" size={15} />Slice</button>
          {:else if f.queueable}
            <div class="qacts">
              <button data-needs="queue" class="btn btn-ghost btn-sm slicebtn" onclick={() => addToQueue(f)} disabled={queuingId === f.id}>
                {queuingId === f.id ? 'Queuing' : 'Add to queue'}
              </button>
              <button data-needs="queue" class="btn btn-ghost btn-sm slicebtn" onclick={() => openBatch(f)} title="Print on multiple printers with staggered heat-up">⧉ Batch</button>
            </div>
          {/if}
        </div>
      </div>
    {/each}
  </div>
{/if}

{#if preview}
  <div class="overlay" role="presentation" onclick={closePreview}>
    <div class="dialog card preview-dialog" role="dialog" onclick={(e) => e.stopPropagation()}>
      <div class="dhead">
        <div><span class="eyebrow">Preview</span><h3>{preview.name}</h3></div>
        <button class="btn btn-ghost btn-sm" onclick={closePreview} aria-label="Close"><Icon name="x" size={16} /></button>
      </div>

      {#if preview.queueable}
        <div class="tabs">
          <button class="tab" class:on={previewTab === 'toolpath'} onclick={() => (previewTab = 'toolpath')}>Toolpath</button>
          <button class="tab" class:on={previewTab === 'image'} onclick={() => (previewTab = 'image')}>Image</button>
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
              <button class="plate" class:on={i === curPlate} onclick={() => { curPlate = i; thumbBroken = false; }}>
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
          <button data-needs="queue" class="btn btn-ghost" onclick={() => { const f = preview; closePreview(); openBatch(f); }}>⧉ Batch</button>
        {/if}
        <a class="btn btn-ghost" href={api.fileDownloadUrl(preview.id)} download={preview.filename || preview.name || true}>Download</a>
        <button class="btn btn-ghost" onclick={closePreview}>Close</button>
      </div>
    </div>
  </div>
{/if}

{#if batchFile}
  <div class="overlay" role="presentation" onclick={closeBatch}>
    <div class="dialog card" role="dialog" onclick={(e) => e.stopPropagation()}>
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
            <label class="prow" class:off={!p.connected}>
              <input type="checkbox" bind:checked={p.sel} disabled={!p.connected || p.busy} />
              <span class="pn">{p.name}</span>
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
          <p class="muted hint">Printers on different circuits preheat in parallel. Set circuits in <a href="{basePath}/app/settings">Settings, Power circuits</a>. You can override the wait any time from the <a href="{basePath}/app/queue">queue</a>.</p>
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
  .head { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 1.4rem; }
  .head h1 { margin: 0; }
  .uperr { color: var(--ophq-danger); font-size: 0.88rem; margin: -0.8rem 0 1rem; }
  .empty { text-align: center; padding: 2.6rem; }
  .empty .ic { font-size: 1.8rem; margin-bottom: 0.3rem; }
  .empty p { max-width: 48ch; margin: 0.6rem auto 0; }
  .files { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
  .file { display: flex; flex-direction: column; gap: 0.4rem; padding: 0.7rem; }
  .kind { font-size: 0.72rem; color: var(--ophq-primary-2); }
  .fname { font-weight: 500; word-break: break-word; font-size: 0.92rem; }

  /* preview thumbnail on each card */
  .thumb { position: relative; width: 100%; aspect-ratio: 1/1; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-bg-2); padding: 0; overflow: hidden; cursor: pointer; display: block; }
  .thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .thumb-fallback { position: absolute; inset: 0; display: none; place-items: center; }
  .tk { font-size: 0.85rem; color: var(--ophq-primary-2); letter-spacing: 0.04em; }
  .peek { position: absolute; bottom: 0.3rem; right: 0.4rem; font-size: 0.66rem; color: var(--ophq-text-2); background: rgba(6,10,16,0.7); padding: 0.1rem 0.35rem; border-radius: 999px; opacity: 0; transition: opacity 0.15s; }
  .thumb:hover .peek { opacity: 1; }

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
  .bar .input { width: 240px; }
  .bar .sorts { margin-left: auto; }
  .file { position: relative; }
  .file.picked { border-color: var(--ah-accent); box-shadow: 0 0 0 1px var(--ah-accent) inset; }
  .pickbox { position: absolute; top: 1rem; left: 1rem; z-index: 2; line-height: 0; padding: 4px; border: 1px solid var(--ah-panel-line); border-radius: 8px; background: var(--ah-solid-panel); }
  .pickbox input { accent-color: var(--ah-accent); }
  .info { display: flex; justify-content: space-between; gap: 8px; }
  .file a.chip { align-self: flex-start; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; text-decoration: none; }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: auto; padding-top: 0.5rem; }
  .sz { font-size: 0.8rem; }
  .slicebtn { padding: 0.3rem 0.6rem; font-size: 0.8rem; }
  .qacts { display: flex; gap: 0.4rem; flex-wrap: wrap; }

  .plist { display: flex; flex-direction: column; gap: 0.35rem; max-height: 260px; overflow-y: auto; margin-bottom: 0.4rem; }
  .prow { display: flex; align-items: center; gap: 0.6rem; padding: 0.45rem 0.6rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); cursor: pointer; }
  .prow.off { opacity: 0.55; cursor: default; }
  .prow input { width: auto; accent-color: var(--ophq-primary); }
  .prow .pn { flex: 1; font-size: 0.9rem; }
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

  .toast { display: flex; align-items: center; gap: 1rem; justify-content: space-between;
    padding: 0.7rem 1rem; border-radius: var(--radius-sm); margin: -0.6rem 0 1.1rem; font-size: 0.9rem; border: 1px solid; }
  .toast.ok { color: var(--ophq-success); border-color: rgba(155,226,143,0.3); background: rgba(155,226,143,0.08); }
  .toast.err { color: var(--ophq-danger); border-color: rgba(230,103,103,0.3); background: rgba(230,103,103,0.08); }
  .toast .tlink { color: inherit; font-weight: 600; white-space: nowrap; }
  .q-opt { display: flex; align-items: center; gap: 0.5rem; margin: 0.6rem 0 0.2rem; font-size: 0.9rem; color: var(--ophq-text-2); cursor: pointer; }
  .q-opt input { width: auto; accent-color: var(--ophq-primary); }
</style>
