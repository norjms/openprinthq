<script>
  // Filaments from their makers: a file dropped here, or one found in the open collections some makers and groups keep.
  // A file is read in the browser (filamentImport.js) and what it holds is shown before anything is saved.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import Icon from './AppIcon.svelte';
  import ModalShell from './ModalShell.svelte';
  import { api } from '#lib/api.js';
  import { read, collect, ACCEPT, ImportError } from '#lib/filamentImport.js';
  import { newForm, body, short, fullName } from '#lib/filaments.js';

  let { info, onclose = () => {}, onedit = () => {}, ondone = () => {} } = $props();
  const keys = $derived(new Map(info.fields.map((f) => [f.key, f])));

  let tab = $state('file');
  let over = $state(false), busy = $state(false);
  let error = $state(null);
  let notes = $state([]);
  let found = $state(null);        // what was read: [{ ...filament, pick, source }]
  let picker = $state();

  async function take(files, source = null) {
    busy = true; error = null; notes = []; found = null;
    const all = [], bad = [];
    try {
      for (const f of files) {
        try {
          const r = await read(f.name, f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(await f.arrayBuffer()), keys);
          all.push(...r.profiles.map((p) => ({ ...p, from: f.name })));
          notes.push(...r.notes);
        } catch (e) { bad.push(e instanceof ImportError ? e.message : `${f.name} could not be read.`); }
      }
      if (!all.length) { error = bad[0] || 'There was nothing to read.'; return; }
      notes.push(...bad);
      const from = files.length === 1 ? files[0].name : `${files.length} files`;
      const mine = new Set(models);
      found = collect(all).map((f) => ({
        ...f, name: f.line, pick: false,
        // What the file says about printers that aren't here is not kept.
        printers: Object.fromEntries(Object.entries(f.printers).filter(([m]) => mine.has(m))),
        here: f.models.filter((m) => mine.has(m)),
        base: inheritedBase(f), source: source || { kind: 'file', name: from }
      }));
      if (found.length === 1) found[0].pick = true;
    } finally { busy = false; }
  }
  const models = $derived(info.printers.map((p) => p.model));
  // "Generic ABS @BBL X1C" in the file: start from Generic ABS here too, when the slicer has it.
  const inheritedBase = (f) => { const n = f.inherits.map((i) => i.replace(/\s*@.*$/, '')).find((i) => info.bases.some((b) => b.name === i)); return n || ''; };
  const drop = (e) => { e.preventDefault(); over = false; take([...e.dataTransfer.files]); };

  const picked = $derived((found || []).filter((f) => f.pick));
  const known = (f) => info.filaments.some((x) => fullName(x.vendor, x.name).toLowerCase() === fullName(f.vendor, f.name).toLowerCase());
  const temp = (f) => [f.settings.nozzle_temperature && `${f.settings.nozzle_temperature} °C nozzle`, (f.settings.textured_plate_temp || f.settings.hot_plate_temp) && `${f.settings.textured_plate_temp || f.settings.hot_plate_temp} °C bed`,
    f.settings.filament_max_volumetric_speed && `${f.settings.filament_max_volumetric_speed} mm³/s`].filter(Boolean).join(', ');

  function review(f) { onedit(newForm({ vendor: f.vendor, line: f.name, type: f.type, settings: f.settings, printers: f.printers, base: f.base, source: f.source })); }
  async function add() {
    if (picked.length === 1) return review(picked[0]);
    busy = true; error = null;
    try {
      const r = await api.addFilaments(picked.map((f) => body(newForm({ vendor: f.vendor, line: f.name, type: f.type, settings: f.settings, printers: f.printers, base: f.base, source: f.source }))));
      if (r.failed.length) { error = `${r.added} added. ${r.failed.map((x) => `${x.name}: ${x.error}`).slice(0, 3).join(' ')}`; found = found.filter((f) => r.failed.some((x) => x.name === fullName(f.vendor, f.name))); ondone(r.added, false); }
      else ondone(r.added, true);
    } catch (e) { error = e.message || 'They could not be added.'; }
    finally { busy = false; }
  }

  // ---- open collections ----
  let q = $state(''), hits = $state(null), looking = $state(false), t;
  function search() {
    clearTimeout(t);
    t = setTimeout(async () => {
      if (q.trim().length < 2) { hits = null; return; }
      looking = true; error = null;
      const now = q;
      try { const r = await api.filamentsOnline(now.trim()); if (now === q) hits = r; }
      catch (e) { error = e.message || 'The collections could not be reached.'; }
      finally { looking = false; }
    }, 350);
  }
  async function fetchHit(h) {
    busy = true; error = null;
    try {
      const r = await api.filamentOnlineFiles(h.source, h.id);
      await take(r.files.map((f) => ({ name: f.name, bytes: new TextEncoder().encode(f.text) })), { kind: h.source, name: h.collection, url: r.url, license: h.license });
    } catch (e) { error = e.message || 'It could not be fetched.'; }
    finally { busy = false; }
  }
</script>

<ModalShell title="Import a filament" subtitle="From its maker's profile, slicer file or data sheet" width="820px" {busy} {onclose}>
  {#if !found}
    <div class="ah-seg seg" role="tablist" aria-label="Where from">
      <button role="tab" aria-selected={tab === 'file'} onclick={() => { tab = 'file'; error = null; }}>A file</button>
      <button role="tab" aria-selected={tab === 'online'} onclick={() => { tab = 'online'; error = null; }}>Find online</button>
    </div>
    {#if tab === 'file'}
      <div class="drop" class:over role="region" aria-label="Drop files here" ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} ondrop={drop}>
        <Icon name="upload" size={26} />
        <div><b>Drop the maker's file here</b><p>or <button class="link" onclick={() => picker.click()}>pick it from your computer</button></p></div>
        <input bind:this={picker} type="file" multiple accept={ACCEPT} hidden onchange={(e) => take([...e.currentTarget.files])} />
      </div>
      <div class="kinds">
        <div><b>Bambu Studio and OrcaSlicer</b><span>.json, .bbsflmt, .orca_filament, .zip</span></div>
        <div><b>PrusaSlicer</b><span>.ini, one preset or a bundle</span></div>
        <div><b>A project</b><span>.3mf with its filaments</span></div>
        <div><b>Cura</b><span>.xml.fdm_material</span></div>
        <div><b>OpenPrintTag</b><span>.yaml</span></div>
        <div><b>Data sheet</b><span>.pdf, the numbers in its text</span></div>
      </div>
    {:else}
      <input class="input" type="search" bind:value={q} oninput={search} placeholder="Search by maker or name, like polylite pla" aria-label="Search" />
      <p class="hint">Polymaker's and colorFabb's own profiles, and the OpenPrintTag database of over 140 makers. All three are free to use.</p>
      <div class="list">
        {#each hits || [] as h (h.source + h.id)}
          <button class="hit" onclick={() => fetchHit(h)} disabled={busy}><span><b>{h.name}</b><span class="sub">{h.collection}{#if h.what}, {h.what}{/if}</span></span><span class="chip">{h.license}</span></button>
        {:else}<p class="none">{looking ? 'Searching' : hits ? 'Nothing by that name.' : ''}</p>{/each}
      </div>
    {/if}
  {:else}
    <div class="list tall">
      {#each found as f (f.vendor + f.line)}
        <label class="hit">
          <input type="checkbox" bind:checked={f.pick} />
          <span class="grow"><b>{fullName(f.vendor, f.name)}</b>
            <span class="sub">{f.type || 'Material not named'}{#if temp(f)}, {temp(f)}{/if}{#if f.here.length}, tuned for {f.here.map(short).join(', ')}{/if}</span>
            {#each f.notes as n (n)}<span class="sub">{n}</span>{/each}</span>
          {#if known(f)}<span class="chip warn">You have this one</span>{/if}
          <button class="btn btn-sm" onclick={(e) => { e.preventDefault(); review(f); }}>Review</button>
        </label>
      {/each}
    </div>
    {#each notes as n (n)}<p class="hint">{n}</p>{/each}
  {/if}
  {#if busy}<p class="hint">Reading</p>{/if}
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  {#snippet footer()}
    {#if found}<button class="btn" onclick={() => { found = null; error = null; }} disabled={busy}><Icon name="back" size={16} />Back</button>
      <button class="btn btn-primary" onclick={add} disabled={busy || !picked.length}>{picked.length > 1 ? `Add ${picked.length} filaments` : 'Review and add'}</button>
    {:else}<button class="btn" onclick={onclose}>Cancel</button>{/if}
  {/snippet}
</ModalShell>

<style>
  .seg { display: inline-flex; gap: 2px; margin-bottom: 14px; }
  .seg button { font: 13px var(--ah-font-sans); padding: 5px 14px; border: 0; border-radius: var(--ah-radius-pill); background: none; color: var(--ah-text-2); cursor: pointer; }
  .seg button[aria-selected='true'] { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
  .drop { display: flex; align-items: center; justify-content: center; gap: 16px; min-height: 170px; border: 1.5px dashed var(--ah-panel-line); border-radius: var(--ah-radius-choice); background: var(--ah-panel); }
  .drop.over { border-color: var(--ah-accent, #8fd3ff); background: var(--ah-chip-live-bg); }
  .drop p { margin: 2px 0 0; font-size: calc(13.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .link { background: none; border: 0; padding: 0; font: inherit; color: var(--ah-text); text-decoration: underline; cursor: pointer; }
  .kinds { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px 18px; margin-top: 16px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .kinds div { display: flex; flex-direction: column; gap: 2px; }
  .kinds span { color: var(--ah-text-2); font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .hint { font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); margin: 8px 0 0; }
  .list { display: flex; flex-direction: column; margin-top: 10px; height: 300px; overflow-y: auto; }
  .list.tall { height: auto; max-height: 420px; margin-top: 0; }
  .hit { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 4px; border: 0; border-bottom: 1px solid var(--ah-row-line); background: none; color: inherit; font: 14px var(--ah-font-sans); text-align: left; cursor: pointer; }
  .hit:hover { background: var(--ah-panel); }
  .hit b { font-weight: 550; }
  .sub { display: block; font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); margin-top: 2px; }
  .grow { flex: 1; min-width: 0; }
  .none { color: var(--ah-text-2); font-size: calc(13.5px * var(--ophq-text-scale, 1)); }
  .err { color: var(--ophq-danger); font-size: calc(13.5px * var(--ophq-text-scale, 1)); }
  @media (max-width: 700px) { .kinds { grid-template-columns: 1fr 1fr; } }
</style>
