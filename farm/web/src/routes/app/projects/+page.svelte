<script>
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount, tick } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import SliceDialog from '#lib/components/SliceDialog.svelte';
  import { prettyModel } from '#lib/models.js';

  let loading = $state(true);
  let error = $state(null);
  let projects = $state([]);

  let cur = $state('USD');
  const CUR_SYM = { USD: '$', EUR: '€', GBP: '£', CAD: '$', AUD: '$', NZD: '$', JPY: '¥', CNY: '¥', CHF: 'CHF ', SEK: 'kr ', NOK: 'kr ', DKK: 'kr ', PLN: 'zł ', INR: '₹', ZAR: 'R ', BRL: 'R$ ', MXN: '$' };
  const sym = $derived(CUR_SYM[cur] || (cur + ' '));
  const money = (v) => sym + (Number(v) || 0).toFixed(2);

  // create form
  let creating = $state(false);
  let nf = $state({ name: '', description: '', color: '#7c6cff', target_count: '' });
  let saving = $state(false);
  let cErr = $state(null);

  // detail
  let openId = $state(null);
  let detail = $state(null);       // { project, archives, queue }
  let detailLoading = $state(false);

  function norm(d) {
    const arr = Array.isArray(d) ? d : (d?.projects || d?.items || []);
    return arr.map((p) => ({
      id: p.id, name: p.name, description: p.description, color: p.color || '#7c6cff',
      status: (p.status || 'active').toString(),
      target: p.target_count ?? p.target_parts_count ?? null,
      archives: p.archive_count ?? 0, total: p.total_items ?? 0, completed: p.completed_count ?? 0
    }));
  }
  async function load() {
    loading = true; error = null;
    try {
      const eng = await api.engineSettings().catch(() => null);
      if (eng?.currency) cur = eng.currency;
      projects = norm(await api.projects());
    }
    catch (e) { error = e.status === 409 ? 'no-instance' : (e.message || 'engine unreachable'); }
    finally { loading = false; }
  }
  // ?project=12 opens that one: where the desktop app's links to a project lead.
  onMount(async () => {
    await load();
    const asked = Number(new URL(location.href).searchParams.get('project'));
    if (!projects.some((p) => p.id === asked) || openId === asked) return;
    toggleOpen(asked); await tick();
    document.getElementById(`project-${asked}`)?.scrollIntoView({ block: 'start' });
  });

  async function create() {
    if (!nf.name.trim()) { cErr = 'Name is required.'; return; }
    saving = true; cErr = null;
    try {
      const body = { name: nf.name.trim(), description: nf.description || null, color: nf.color };
      if (nf.target_count) body.target_count = Number(nf.target_count);
      await api.createProject(body);
      creating = false; nf = { name: '', description: '', color: '#7c6cff', target_count: '' };
      await load();
    } catch (e) { cErr = e.message || 'could not create project'; }
    finally { saving = false; }
  }

  async function toggleOpen(id) {
    if (openId === id) { openId = null; detail = null; bom = []; versions = []; return; }
    openId = id; detail = null; bom = []; versions = []; showAllVersions = false; vMsg = null; detailLoading = true;
    try {
      const [archives, queue, bomList, vers] = await Promise.all([
        api.projectArchives(id).catch(() => []),
        api.projectQueue(id).catch(() => []),
        api.projectBom(id).catch(() => []),
        api.projectVersions(id).catch(() => null)
      ]);
      versions = normVersions(vers);
      detail = {
        archives: Array.isArray(archives) ? archives : (archives?.items || archives?.archives || []),
        queue: Array.isArray(queue) ? queue : (queue?.items || queue?.queue || [])
      };
      bom = normBom(bomList);
    } catch { detail = { archives: [], queue: [] }; }
    finally { detailLoading = false; }
  }

  // ---- versions: what OrcaSlicer sent and what was re-sliced, newest first ----
  // A version without a project file of its own (a re-slice) uses the newest older one's, so it can be
  // re-sliced again or opened in OrcaSlicer.
  let versions = $state([]);
  let showAllVersions = $state(false);
  let vMsg = $state(null);               // { kind, text }
  let desktopOpenOk = $state(false);
  let opening = $state(null);            // version folder id being opened in OrcaSlicer
  let reslice = $state(null);            // { projectId, version, file }
  onMount(() => { api.slicerInfo().then((i) => (desktopOpenOk = Boolean(i?.desktop_open))).catch(() => {}); });

  const FIT = { as_laid_out: '', moved: 'moved on the bed to fit', turned_flat: 'turned flat on the bed to fit' };
  function normVersions(d) {
    const list = (d?.versions || []).map((v) => {
      const files = (v.files || []).map((f) => ({
        id: f.id, name: f.filename, project: !!f.is_project_file, sliced: !!f.sliced,
        model: f.sliced_for_model ? (prettyModel(f.sliced_for_model) || f.sliced_for_model) : '',
        fit: FIT[f.fit_to_bed] || '', time: f.print_time_seconds || null
      }));
      return { id: v.folder_id, name: v.name, isVersion: !!v.is_version, files,
        own: files.find((f) => f.project) || null, sliced: files.filter((f) => f.sliced) };
    });
    let older = null;
    for (let i = list.length - 1; i >= 0; i--) {
      list[i].projectFile = list[i].own || older;
      if (list[i].own) older = list[i].own;
    }
    return list;
  }
  const shownVersions = $derived(showAllVersions ? versions : versions.slice(0, 3));
  async function reloadVersions(id) { versions = normVersions(await api.projectVersions(id).catch(() => null)); }

  function startReslice(p, v) { vMsg = null; reslice = { projectId: p.id, projectName: p.name, version: v, file: v.projectFile }; }
  async function newVersionFor(printer) {
    const made = await api.createProjectVersion(reslice.projectId, 'for ' + printer.name);
    return { output_folder_id: made.folder_id };
  }
  async function resliced(r) {
    const pid = reslice?.projectId;
    reslice = null;
    if (pid) await reloadVersions(pid);
    const n = r?.libraryFileIds?.length || 0;
    vMsg = { kind: 'ok', text: `Re-sliced ${n} plate${n === 1 ? '' : 's'} into a new version. Queue it from the Queue page.` };
  }
  async function openInOrca(v) {
    if (!v.projectFile) return;
    opening = v.id; vMsg = null;
    try {
      const r = await api.desktopOpen(v.projectFile.id, v.projectFile.name);
      window.location.href = '/open/orcaslicer?sent=' + encodeURIComponent(r?.sent || v.projectFile.name);
    } catch (e) { vMsg = { kind: 'err', text: e.message || 'could not send it to OrcaSlicer' }; }
    finally { opening = null; }
  }
  function fmtTime(sec) {
    if (!sec) return '';
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  // ---- BOM / bill of materials (#22) ----
  let bom = $state([]);
  let bomForm = $state({ name: '', quantity_needed: 1, unit_price: '' });
  let bomBusy = $state(false);
  function normBom(d) {
    const arr = Array.isArray(d) ? d : (d?.items || d?.bom || []);
    return arr.map((b) => ({
      id: b.id, name: b.name, needed: b.quantity_needed ?? 1, acquired: b.quantity_acquired ?? 0,
      unitPrice: b.unit_price ?? null, url: b.sourcing_url || '', remarks: b.remarks || '',
      complete: b.is_complete ?? ((b.quantity_acquired ?? 0) >= (b.quantity_needed ?? 1))
    }));
  }
  const bomRollup = $derived.by(() => {
    let done = 0, cost = 0;
    for (const b of bom) { if (b.complete || b.acquired >= b.needed) done++; cost += (b.unitPrice || 0) * b.needed; }
    return { total: bom.length, done, cost };
  });
  let bomErr = $state('');
  const couldNot = (what, e) => { bomErr = `${what}: ${e?.message || 'the farm did not answer'}`; };
  async function addBom() {
    if (!bomForm.name.trim() || bomBusy) return;
    bomBusy = true; bomErr = '';
    try {
      const body = { name: bomForm.name.trim(), quantity_needed: Math.max(1, Number(bomForm.quantity_needed) || 1) };
      if (bomForm.unit_price !== '') body.unit_price = Number(bomForm.unit_price);
      await api.addBomItem(openId, body);
      bomForm = { name: '', quantity_needed: 1, unit_price: '' };
      bom = normBom(await api.projectBom(openId).catch(() => []));
    } catch (e) { couldNot('The part was not added', e); } finally { bomBusy = false; }
  }
  async function setAcquired(item, delta) {
    const next = Math.max(0, item.acquired + delta);
    bomErr = '';
    try { await api.updateBomItem(openId, item.id, { quantity_acquired: next }); bom = normBom(await api.projectBom(openId).catch(() => [])); }
    catch (e) { couldNot(`The number of ${item.name} was not saved`, e); }
  }
  async function delBom(item) {
    bomErr = '';
    try { await api.deleteBomItem(openId, item.id); bom = bom.filter((b) => b.id !== item.id); }
    catch (e) { couldNot(`${item.name} was not taken off`, e); }
  }

  const pct = (p) => (p.target && p.target > 0 ? Math.min(100, Math.round((p.completed / p.target) * 100)) : null);
  function stone(s) {
    s = (s || '').toLowerCase();
    if (/done|complete|finish/.test(s)) return 'ok';
    if (/hold|pause|archiv/.test(s)) return 'accent';
    return 'primary';
  }
</script>

<PageTitle page="Projects" />

<PageHead title="Projects" description="Group prints into jobs. Track parts, progress and cost per project.">
  {#snippet actions()}
    <button data-needs="queue" class="btn btn-primary" onclick={() => (creating = !creating)}>{creating ? 'Close' : 'New project'}</button>
  {/snippet}
</PageHead>

{#if creating}
  <div class="card card-pad form">
    <div class="frow">
      <div class="fld grow"><label for="pn">Name</label><input id="pn" class="input" bind:value={nf.name} placeholder="Client order #1024" /></div>
      <div class="fld"><label for="pt">Target parts</label><input id="pt" class="input sm" type="number" min="0" bind:value={nf.target_count} placeholder="" /></div>
      <div class="fld"><label for="pc">Color</label><input id="pc" class="input color" type="color" bind:value={nf.color} /></div>
    </div>
    <div class="fld"><label for="pd">Description</label><input id="pd" class="input" bind:value={nf.description} placeholder="Optional" /></div>
    {#if cErr}<p class="err">{cErr}</p>{/if}
    <div class="flex gap"><button class="btn btn-primary btn-sm" onclick={create} disabled={saving}>{saving ? 'Creating' : 'Create project'}</button></div>
  </div>
{/if}

{#if loading}
  <div class="card card-pad muted">Loading projects</div>
{:else if error === 'no-instance'}
  <div class="card card-pad"><p class="muted">Provision your instance from the <a href="{basePath}/app">overview</a> first.</p></div>
{:else if error}
  <EngineError {error} onretry={load} />
{:else if projects.length === 0}
  <div class="card card-pad empty">
    <div class="ic"><Icon name="folder" size={28} /></div><h3>No projects yet</h3>
    <p class="muted">Create a project to group related prints, a client order, a multi-part assembly, a production run, and track its parts and progress.</p>
  </div>
{:else}
  <div class="plist">
    {#each projects as p (p.id)}
      <div class="card proj" id="project-{p.id}">
        <button class="phead" onclick={() => toggleOpen(p.id)}>
          <span class="swatch" style="background:{p.color}"></span>
          <span class="pmeta">
            <span class="pn">{p.name}</span>
            {#if p.description}<span class="muted pd">{p.description}</span>{/if}
          </span>
          <span class="pstats mono">
            <span class="chip {stone(p.status)}">{p.status}</span>
            <span class="muted">{p.archives} job{p.archives === 1 ? '' : 's'}</span>
            {#if p.target}<span class="muted">{p.completed}/{p.target}</span>{/if}
          </span>
        </button>
        {#if pct(p) != null}
          <div class="bar"><div class="fill" style="width:{pct(p)}%"></div></div>
        {/if}
        {#if openId === p.id}
          <div class="pdetail">
            {#if detailLoading}
              <p class="muted tiny">Loading</p>
            {:else if detail}
              <div class="dcol">
                <span class="dh">Prints ({detail.archives.length})</span>
                {#if detail.archives.length}{#each detail.archives.slice(0, 8) as a}<div class="drow">{a.print_name || a.name || a.filename || 'Print'}<span class="muted mono">{(a.status || '').toString()}</span></div>{/each}{:else}<p class="muted tiny">No prints linked yet.</p>{/if}
              </div>
              <div class="dcol">
                <span class="dh">Queued ({detail.queue.length})</span>
                {#if detail.queue.length}{#each detail.queue.slice(0, 8) as q}<div class="drow">{q.library_file_name || q.name || 'Job'}<span class="muted mono">{(q.status || '').toString()}</span></div>{/each}{:else}<p class="muted tiny">Nothing queued.</p>{/if}
              </div>
            {/if}
          </div>
          {#if !detailLoading}
            <div class="vers">
              <div class="vhead">
                <span class="dh">Versions{#if versions.length} ({versions.length}){/if}</span>
                {#if versions.some((v) => v.sliced.length)}
                  <a class="btn btn-ghost btn-sm" href="{basePath}/app/queue?project={p.id}">Queue it on the Queue page</a>
                {/if}
              </div>
              {#if vMsg}<p class={vMsg.kind === 'ok' ? 'okmsg' : 'err'}>{vMsg.text}</p>{/if}
              {#if versions.length === 0}
                <p class="muted tiny">Nothing sent yet. In OrcaSlicer, pick this project in the OpenPrintHQ panel, then Print or Send: each send is kept here as a version.</p>
              {:else}
                {#each shownVersions as v (v.id)}
                  <div class="ver">
                    <div class="vtop">
                      <span class="vn">{v.name}</span>
                      <span class="vacts">
                        <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => startReslice(p, v)} disabled={!v.projectFile}
                          title={v.projectFile ? 'Slice it again for another printer, keeping each model at its angle to the bed' : 'This version has no project file to slice again'}>Reslice for another printer</button>
                        {#if desktopOpenOk}
                          <button data-needs="queue" class="btn btn-ghost btn-sm" onclick={() => openInOrca(v)} disabled={!v.projectFile || opening === v.id}>
                            <Icon name="external" size={13} />{opening === v.id ? 'Opening' : 'Open in OrcaSlicer'}</button>
                        {/if}
                      </span>
                    </div>
                    <div class="vfiles">
                      {#each v.files as f (f.id)}
                        <div class="vf">
                          <span class="vfn">{f.name}</span>
                          <span class="muted mono vfm">{f.project ? 'project file' : [f.model ? 'for ' + f.model : '', fmtTime(f.time), f.fit].filter(Boolean).join(' · ')}</span>
                        </div>
                      {/each}
                      {#if !v.own && v.projectFile}<p class="muted tiny">Sliced from {v.projectFile.name}.</p>{/if}
                    </div>
                  </div>
                {/each}
                {#if versions.length > 3}
                  <button class="btn btn-ghost btn-sm" onclick={() => (showAllVersions = !showAllVersions)}>{showAllVersions ? 'Show fewer' : `Show all ${versions.length}`}</button>
                {/if}
              {/if}
            </div>
            <div class="bom">
              <div class="bomh">
                <span class="dh">Bill of materials{#if bomRollup.total}, {bomRollup.done}/{bomRollup.total} complete{#if bomRollup.cost > 0} · {money(bomRollup.cost)}{/if}{/if}</span>
              </div>
              {#if bom.length}
                <div class="bomlist">
                  {#each bom as b (b.id)}
                    <div class="bomrow" class:done={b.complete || b.acquired >= b.needed}>
                      <span class="bn">{b.name}{#if b.url} <a href={b.url} target="_blank" rel="noopener" class="src" aria-label="Open source link"><Icon name="external" size={13} /></a>{/if}</span>
                      <span class="qty">
                        <button data-needs="queue" class="stp" onclick={() => setAcquired(b, -1)} disabled={b.acquired <= 0} aria-label="decrease">−</button>
                        <span class="qn mono">{b.acquired}/{b.needed}</span>
                        <button data-needs="queue" class="stp" onclick={() => setAcquired(b, 1)} aria-label="increase">+</button>
                      </span>
                      {#if b.unitPrice != null}<span class="up muted mono">{money(b.unitPrice)}</span>{:else}<span class="up"></span>{/if}
                      <button data-needs="queue" class="del" onclick={() => delBom(b)} aria-label="Remove"><Icon name="x" size={14} /></button>
                    </div>
                  {/each}
                </div>
              {:else}
                <p class="muted tiny">No parts listed. Add the components this assembly needs.</p>
              {/if}
              {#if bomErr}<p class="err" role="alert">{bomErr}</p>{/if}
              <div data-needs="queue" class="bomadd">
                <input class="input" placeholder="Part / component name" bind:value={bomForm.name} onkeydown={(e) => e.key === 'Enter' && addBom()} />
                <input class="input qi" type="number" min="1" bind:value={bomForm.quantity_needed} title="Quantity needed" />
                <input class="input pi" type="number" min="0" step="0.01" placeholder="unit $" bind:value={bomForm.unit_price} title="Unit price" />
                <button class="btn btn-ghost btn-sm" onclick={addBom} disabled={bomBusy || !bomForm.name.trim()}>Add part</button>
              </div>
            </div>
          {/if}
        {/if}
      </div>
    {/each}
  </div>
{/if}

{#if reslice}
  <SliceDialog file={{ id: reslice.file.id, name: reslice.file.name }} title={`Reslice “${reslice.projectName}” for another printer`}
    note="Each model keeps its angle to the bed. It is moved on the bed to fit, and turned flat on the bed only if it still does not fit; it is never tipped or flipped, so it needs the same supports. If it cannot fit without that, slicing stops. The plates go into a new version of the project."
    allPlates queueOption={false} showOpenInOrca={false} extraBody={{ fit_to_bed: true }}
    beforeSlice={newVersionFor} onclose={() => (reslice = null)} ondone={resliced} />
{/if}

<style>
  .vers { padding: 0.4rem 1.1rem 0.9rem; border-top: 1px solid var(--ophq-border); }
  .vhead { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; margin: 0.6rem 0 0.4rem; }
  .vhead .dh { margin: 0; }
  .ver { border: 1px solid var(--ophq-border-soft); border-radius: var(--radius-sm); background: var(--ophq-surface); padding: 0.55rem 0.7rem; margin-bottom: 0.5rem; }
  .vtop { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
  .vn { font-weight: 600; font-size: 0.9rem; }
  .vacts { display: flex; gap: 0.35rem; flex-wrap: wrap; }
  .vfiles { margin-top: 0.35rem; display: flex; flex-direction: column; gap: 0.15rem; }
  .vf { display: flex; justify-content: space-between; gap: 0.8rem; font-size: 0.84rem; }
  .vfn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .vfm { font-size: 0.76rem; white-space: nowrap; }
  .okmsg { color: var(--ophq-success); font-size: 0.88rem; }
  .form { margin-bottom: 1.2rem; display: flex; flex-direction: column; gap: 0.7rem; }
  .frow { display: flex; gap: 0.8rem; flex-wrap: wrap; }
  .fld { display: flex; flex-direction: column; gap: 0.3rem; }
  .fld.grow { flex: 1; min-width: 200px; }
  .fld label { font-size: 0.8rem; color: var(--ophq-text-2); }
  .input.sm { max-width: 110px; } .input.color { max-width: 60px; padding: 0.2rem; height: 38px; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; }
  .empty { text-align: center; padding: 2.6rem; } .empty .ic { font-size: 1.8rem; }
  .empty p { max-width: 48ch; margin: 0.6rem auto 0; }
  .plist { display: flex; flex-direction: column; gap: 0.8rem; }
  .proj { overflow: hidden; }
  .phead { width: 100%; display: flex; align-items: center; gap: 0.9rem; padding: 0.9rem 1.1rem; background: none; border: none; cursor: pointer; text-align: left; color: var(--ophq-text); }
  .phead:hover { background: var(--ophq-surface-2); }
  .swatch { width: 14px; height: 14px; border-radius: 4px; flex-shrink: 0; }
  .pmeta { display: flex; flex-direction: column; gap: 0.1rem; flex: 1; }
  .pn { font-weight: 600; }
  .pd { font-size: 0.82rem; }
  .pstats { display: flex; align-items: center; gap: 0.8rem; font-size: 0.8rem; }
  .bar { height: 4px; background: var(--ophq-bg-2); }
  .fill { height: 100%; background: linear-gradient(90deg, var(--ophq-primary), var(--ophq-primary-2)); }
  .pdetail { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2rem; padding: 0.9rem 1.1rem 1.1rem; border-top: 1px solid var(--ophq-border); }
  .dh { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); margin-bottom: 0.4rem; }
  .drow { display: flex; justify-content: space-between; gap: 0.6rem; padding: 0.3rem 0; border-bottom: 1px solid var(--ophq-border-soft); font-size: 0.86rem; }
  .tiny { font-size: 0.8rem; }
  @media (max-width: 720px) { .pdetail { grid-template-columns: 1fr; } .pstats { display: none; } }

  .bom { padding: 0.4rem 1.1rem 1.1rem; border-top: 1px solid var(--ophq-border); }
  .bomh { margin: 0.6rem 0 0.5rem; }
  .bomlist { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.7rem; }
  .bomrow { display: grid; grid-template-columns: 1fr auto auto auto; align-items: center; gap: 0.7rem; padding: 0.35rem 0.5rem; border: 1px solid var(--ophq-border-soft); border-radius: var(--radius-sm); background: var(--ophq-surface); font-size: 0.86rem; }
  .bomrow.done { border-color: rgba(155,226,143,0.35); background: rgba(155,226,143,0.06); }
  .bn { font-weight: 500; }
  .src { color: var(--ophq-primary-2); text-decoration: none; }
  .qty { display: flex; align-items: center; gap: 0.35rem; }
  .stp { width: 22px; height: 22px; border-radius: 5px; border: 1px solid var(--ophq-border); background: var(--ophq-bg-2); color: var(--ophq-text); cursor: pointer; line-height: 1; }
  .stp:disabled { opacity: 0.4; cursor: default; }
  .qn { min-width: 40px; text-align: center; font-size: 0.82rem; }
  .up { font-size: 0.8rem; min-width: 48px; text-align: right; }
  .del { border: none; background: none; color: var(--ophq-muted); cursor: pointer; font-size: 0.8rem; }
  .del:hover { color: var(--ophq-danger); }
  .bomadd { display: flex; gap: 0.4rem; align-items: center; }
  .bomadd .input { flex: 1; }
  .bomadd .qi { max-width: 70px; flex: none; }
  .bomadd .pi { max-width: 90px; flex: none; }
</style>
