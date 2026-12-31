<script>
  // OpenPrintHQ Farm: queue a project's sliced plates. SPDX-License-Identifier: AGPL-3.0-or-later
  //
  // Pick the project and one of its versions (what OrcaSlicer sent, or a re-slice), tick the plates, and choose where
  // they print: one printer, or any printer of the model they were sliced for (the farm starts each on the first
  // one that is ready). Every plate becomes its own job in the project. Queue management lives on the Queue page,
  // so this dialog opens from there.
  import { onMount } from 'svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import PresetSelect from '#lib/components/PresetSelect.svelte';
  import { api } from '#lib/api.js';
  import { prettyModel } from '#lib/models.js';

  let { printers = [], projectId = null, onclose = () => {}, ondone = () => {} } = $props();

  let loading = $state(true);
  let err = $state(null);
  let projects = $state([]);
  let selProject = $state('');
  let versions = $state([]);
  let selVersion = $state('');
  let rows = $state([]);          // [{ key, fileId, plateId, label, model, modelRaw }]
  let picked = $state({});        // key -> true
  let rowsLoading = $state(false);
  let target = $state('printer'); // 'printer' | 'model'
  let selPrinter = $state('');
  let copies = $state(1);
  let hold = $state(false);
  let busy = $state(false);
  let dialogEl = $state(null);
  const projectOpts = $derived(projects.map((p) => ({ value: String(p.id), label: p.name })));
  const versionOpts = $derived(versions.map((v) => ({ value: String(v.id), label: v.name })));
  const printerOpts = $derived(fitPrinters.map((p) => ({ value: String(p.id), label: p.name })));

  const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const sameModel = (a, b) => { a = squash(prettyModel(a) || a); b = squash(prettyModel(b) || b); return !!a && !!b && (a === b || a.endsWith(b) || b.endsWith(a)); };
  const chosen = $derived(rows.filter((r) => picked[r.key]));
  const models = $derived([...new Set(chosen.map((r) => r.modelRaw).filter(Boolean))]);
  const unknownModel = $derived(chosen.some((r) => !r.modelRaw));
  // A specific printer: those that take every ticked plate's model (all printers when the model is not known).
  const fitPrinters = $derived(printers.filter((p) => models.every((m) => sameModel(m, p.model))));
  const canAny = $derived(chosen.length > 0 && !unknownModel);

  onMount(async () => {
    // Focus the dialog so Escape closes it straight away, without a click inside first.
    dialogEl?.focus();
    try {
      const list = await api.projects();
      const arr = Array.isArray(list) ? list : (list?.projects || list?.items || []);
      projects = arr.filter((p) => !p.is_template && String(p.status || 'active').toLowerCase() !== 'archived')
        .map((p) => ({ id: p.id, name: p.name }));
      const first = projects.find((p) => String(p.id) === String(projectId)) || projects[0];
      if (first) await chooseProject(String(first.id));
    } catch (e) { err = e.message || 'could not read the projects'; }
    finally { loading = false; }
  });

  async function chooseProject(id) {
    selProject = id; versions = []; selVersion = ''; rows = []; picked = {};
    if (!id) return;
    const d = await api.projectVersions(Number(id)).catch(() => null);
    versions = (d?.versions || []).filter((v) => (v.files || []).some((f) => f.sliced))
      .map((v) => ({ id: v.folder_id, name: v.name, files: (v.files || []).filter((f) => f.sliced) }));
    if (versions[0]) await chooseVersion(String(versions[0].id));
  }

  async function chooseVersion(id) {
    selVersion = id; rows = []; picked = {};
    const v = versions.find((x) => String(x.id) === id);
    if (!v) return;
    rowsLoading = true;
    try {
      const out = [];
      for (const f of v.files) {
        const modelRaw = f.sliced_for_model || '';
        const model = modelRaw ? (prettyModel(modelRaw) || modelRaw) : '';
        let plates = [];
        if (/\.3mf$/i.test(f.filename || '')) {
          const r = await api.filePlates(f.id).catch(() => null);
          plates = Array.isArray(r?.plates) ? r.plates : [];
        }
        if (plates.length > 1) {
          for (const p of plates) {
            out.push({ key: f.id + ':' + p.index, fileId: f.id, plateId: p.index, model, modelRaw,
              label: `Plate ${p.index}${p.name ? ' · ' + p.name : ''}`, sub: f.filename });
          }
        } else {
          out.push({ key: f.id + ':', fileId: f.id, plateId: null, model, modelRaw, label: f.filename, sub: '' });
        }
      }
      rows = out;
      picked = Object.fromEntries(out.map((r) => [r.key, true]));
      const first = fitPrinters[0];
      selPrinter = first ? String(first.id) : '';
      if (!canAny) target = 'printer';
    } finally { rowsLoading = false; }
  }

  async function queueIt() {
    if (!chosen.length) { err = 'Tick at least one plate.'; return; }
    if (target === 'printer' && !selPrinter) { err = 'Choose a printer.'; return; }
    busy = true; err = null;
    const n = Math.max(1, Math.min(50, Number(copies) || 1));
    const failed = [];
    let made = 0;
    for (const r of chosen) {
      const body = { library_file_id: r.fileId, project_id: Number(selProject), quantity: n };
      if (r.plateId) body.plate_id = r.plateId;
      if (hold) body.manual_start = true;
      if (target === 'printer') body.printer_id = Number(selPrinter);
      else body.target_model = r.modelRaw;
      try { await api.queueAdd(body); made++; }
      catch (e) { failed.push(`${r.label}: ${e.message || 'not queued'}`); }
    }
    busy = false;
    if (failed.length) { err = failed.join(' '); if (made) ondone(made); return; }
    ondone(made);
  }
</script>

<div class="overlay" role="presentation" onclick={() => { if (!busy) onclose(); }}>
  <div class="dialog card" role="dialog" aria-modal="true" aria-label="Queue a project" tabindex="-1" bind:this={dialogEl}
    onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Escape' && !busy) onclose(); }}>
    <div class="dhead">
      <div><span class="eyebrow">Print queue</span><h3>Queue a project</h3></div>
      <button class="btn btn-ghost btn-sm" onclick={onclose} disabled={busy} aria-label="Close"><Icon name="x" size={16} /></button>
    </div>

    {#if loading}
      <p class="muted">Loading your projects</p>
    {:else if projects.length === 0}
      <p class="muted">No projects yet. Create one on the Projects page, then pick it in OrcaSlicer's OpenPrintHQ panel when you send.</p>
    {:else}
      <div class="field">
        <label for="qp-project">Project</label>
        <PresetSelect id="qp-project" options={projectOpts} value={selProject} searchable={projects.length > 8}
          placeholder="Search projects" onchange={chooseProject} disabled={busy} />
      </div>

      {#if versions.length === 0}
        <p class="muted hint">This project has nothing sliced yet.</p>
      {:else}
        <div class="field">
          <label for="qp-version">Version</label>
          <PresetSelect id="qp-version" options={versionOpts} value={selVersion} searchable={false}
            onchange={chooseVersion} disabled={busy} />
        </div>

        <div class="field">
          <span class="lbl">Plates</span>
          {#if rowsLoading}
            <p class="muted hint">Reading the plates</p>
          {:else}
            <div class="plates">
              {#each rows as r (r.key)}
                <label class="prow">
                  <input type="checkbox" checked={!!picked[r.key]} disabled={busy}
                    onchange={(e) => (picked = { ...picked, [r.key]: e.target.checked })} />
                  <span class="pl">{r.label}{#if r.sub}<span class="muted sub">{r.sub}</span>{/if}</span>
                  <span class="muted mono pm">{r.model ? 'for ' + r.model : 'printer not known'}</span>
                </label>
              {/each}
            </div>
          {/if}
        </div>

        <div class="field">
          <span class="lbl">Print on</span>
          <label class="opt">
            <input type="radio" name="qp-target" value="printer" bind:group={target} disabled={busy} />
            <span>A specific printer</span>
          </label>
          {#if target === 'printer'}
            <div class="sub-in"><PresetSelect id="qp-printer" options={printerOpts} bind:value={selPrinter}
              placeholder="Choose a printer" searchable={false} disabled={busy} /></div>
            {#if models.length && fitPrinters.length === 0}<p class="err hint">No printer here takes {models.map((m) => prettyModel(m) || m).join(' and ')}.</p>{/if}
          {/if}
          <label class="opt" title={canAny ? '' : 'Some ticked plates do not say which printer they were sliced for'}>
            <input type="radio" name="qp-target" value="model" bind:group={target} disabled={busy || !canAny} />
            <span>Any compatible printer{#if models.length} ({models.map((m) => prettyModel(m) || m).join(', ')}){/if}, whichever is ready first</span>
          </label>
        </div>

        <div class="frow2">
          <div class="field cp">
            <label for="qp-copies">Copies of each</label>
            <input id="qp-copies" class="input" type="number" min="1" max="50" bind:value={copies} disabled={busy} />
          </div>
          <label class="opt hold">
            <input type="checkbox" bind:checked={hold} disabled={busy} />
            <span>Hold them until I release them</span>
          </label>
        </div>
      {/if}

      {#if err}<p class="err">{err}</p>{/if}
      <div class="flex gap dactions">
        <button class="btn btn-primary" onclick={queueIt} disabled={busy || !chosen.length}>
          {busy ? 'Queueing' : `Queue ${chosen.length} plate${chosen.length === 1 ? '' : 's'}`}
        </button>
        <button class="btn btn-ghost" onclick={onclose} disabled={busy}>Cancel</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .overlay { position: fixed; inset: 0; background: rgba(5, 8, 12, 0.66); backdrop-filter: blur(3px); display: grid; place-items: center; z-index: 100; padding: 1.5rem; overflow: auto; }
  .dialog { width: 100%; max-width: 640px; padding: 1.5rem; max-height: calc(100vh - 3rem); overflow-y: auto; }
  .dhead { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem; }
  .dhead h3 { margin: 0.2rem 0 0; font-size: 1.1rem; }
  .field { display: flex; flex-direction: column; gap: 0.35rem; margin-bottom: 0.9rem; }
  .field label, .lbl { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); font-weight: 500; }
  .hint { font-size: 0.8rem; margin: 0.2rem 0 0; }
  .plates { display: flex; flex-direction: column; gap: 0.3rem; max-height: 260px; overflow-y: auto; }
  .prow { display: grid; grid-template-columns: auto 1fr auto; gap: 0.6rem; align-items: center; padding: 0.4rem 0.6rem; border: 1px solid var(--ophq-border-soft); border-radius: var(--radius-sm); background: var(--ophq-surface); font-size: 0.88rem; cursor: pointer; }
  .pl { display: flex; flex-direction: column; min-width: 0; }
  .pl .sub { font-size: 0.76rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pm { font-size: 0.76rem; white-space: nowrap; }
  .opt { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; color: var(--ophq-text); font-weight: 400; cursor: pointer; }
  /* The app's form rule sizes every input in a .field like a text box; radios and ticks keep their own size. */
  .field input[type='radio'], .field input[type='checkbox'] { width: auto; min-height: 0; padding: 0; margin: 0; flex: none; }
  .sub-in { margin: 0 0 0.3rem 1.6rem; width: auto; max-width: 320px; }
  .frow2 { display: flex; gap: 1.2rem; align-items: flex-end; flex-wrap: wrap; }
  .cp { max-width: 140px; margin-bottom: 0; }
  .hold { margin-bottom: 0.55rem; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; }
  .dactions { margin-top: 1rem; }
</style>
