<script>
  // OpenPrintHQ Farm, the Slice dialog: a library file sliced by the engine's OrcaSlicer for one of the farm's
  // printers. SPDX-License-Identifier: AGPL-3.0-or-later
  //
  // - Printer: the farm's own printers only (control-plane /slicer/printers). Under it, the printer profile when
  //   there is more than one: the person's own OrcaSlicer printer for it (from their Orca Cloud account, the one
  //   the OrcaSlicer desktop syncs with), their other ones saved from the same OrcaSlicer printer, OrcaSlicer's own.
  // - Process: only those for that printer profile.
  // - Filaments: one row per filament the plate uses, each mapped to a filament loaded in the printer (AMS, rack,
  //   external spool); the filament preset follows from the slot and can be changed. A printer that reports no
  //   loaded filament (a Prusa, a Klipper printer) gets a filament preset per row instead.
  // The choices are pure functions in #lib/slice.js. Other pages reuse this dialog: give it the library file, and
  // `ondone` hears the sliced file and the printer it was sliced for. The Projects page re-slices a whole project
  // with it: `allPlates` slices every plate (one file each), `beforeSlice` makes the project's new version first and
  // returns fields for the slice request (its folder), and `extraBody` adds fields such as fit_to_bed.
  import { base as basePath } from '#lib/base.js';
  import { settingsLink } from '#lib/settingsHome.js';
  import { onMount } from 'svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import PresetSelect from '#lib/components/PresetSelect.svelte';
  import { api } from '#lib/api.js';
  import {
    flattenPresets, keyOf, tierLabel, systemPrinterFor, printerProfiles, systemOf, presetsFor, defaultProcess,
    loadedSlots, defaultSlots, presetForSlot, presetForType, hexColour, platesFor, defaultPlate, asksPlate
  } from '#lib/slice.js';

  let {
    file,                     // { id, name }
    onclose = () => {},
    ondone = undefined,       // ({ libraryFileId, printerId, queued }) after a slice
    queueOption = true,       // offer "Add to print queue when slicing finishes"
    showOpenInOrca = true,
    title = undefined,
    note = undefined,         // a line under the title
    allPlates = false,        // slice every plate of the file, each into its own sliced file
    beforeSlice = undefined,  // async (printer) => extra slice-request fields, run once before slicing
    extraBody = undefined     // fields added to every slice request
  } = $props();

  let loading = $state(true);
  let err = $state(null);
  let msg = $state(null);
  let presets = $state({ printer: [], process: [], filament: [] });
  let orcaCloudStatus = $state(null);
  let farmPrinters = $state([]);
  let skipped = $state([]);
  let loaded = $state({});          // printer id -> loaded-spools entry
  let plates = $state([]);
  let embeddedProcess = $state(null);
  let plateId = $state(1);
  let plateFils = $state([]);       // every project filament slot, positional
  let filsLoading = $state(false);

  let selPrinter = $state('');      // farm printer id, as a string
  let selProfile = $state('');      // preset key
  let selProcess = $state('');
  let nozzle = $state(null);
  const isProject = /\.3mf$/i.test(file.name || '');
  let bed = $state('');   // the build plate, for the printers whose profiles go by it
  let slotFor = $state({});         // plate slot_id -> loaded slot key
  let presetPick = $state({});      // plate slot_id -> filament preset key the person chose
  let addQueue = $state(true);
  let slicing = $state(false);
  let progress = $state(null);
  let desktopOpen = $state(false);
  let opening = $state(false);

  const farmPrinter = $derived(farmPrinters.find((p) => String(p.id) === selPrinter) || null);
  const systemName = $derived(farmPrinter ? systemPrinterFor(farmPrinter, presets, nozzle) : null);
  const profiles = $derived(farmPrinter ? printerProfiles(farmPrinter, presets, systemName) : []);
  const profile = $derived(profiles.find((p) => keyOf(p) === selProfile) || profiles[0] || null);
  const sys = $derived(systemOf(profile, systemName));
  const processes = $derived(presetsFor(presets.process, sys, profile?.name));
  const filaments = $derived(presetsFor(presets.filament, sys, profile?.name, 'filament'));
  const slots = $derived(farmPrinter ? loadedSlots(loaded[farmPrinter.id]) : []);
  const usedFils = $derived(plateFils.filter((f) => f.used_in_plate !== false));

  const group = (p) => (p.user ? 'Yours' : 'OrcaSlicer');
  const printerOpts = $derived([
    ...farmPrinters.map((p) => {
      const has = printerProfiles(p, presets, systemPrinterFor(p, presets, null)).length > 0;
      return {
        value: String(p.id), label: p.name,
        sub: has ? p.inherits : 'No OrcaSlicer profile found for it',
        disabled: !has
      };
    }),
    ...skipped.map((p) => ({
      value: 'skip:' + p.id, label: p.name,
      sub: p.why || 'The farm can\'t slice for this printer yet. Slice on a computer and upload the file', disabled: true
    }))
  ]);
  const profileOpts = $derived(profiles.map((p) => ({ value: keyOf(p), label: p.name, sub: tierLabel(p) })));
  const processOpts = $derived(processes.map((p) => ({ value: keyOf(p), label: p.name, group: group(p) })));
  const filamentOpts = $derived(filaments.map((p) => ({ value: keyOf(p), label: p.name, group: group(p), sub: p.filament_type || undefined })));
  const slotOpts = $derived(slots.map((s) => ({ value: s.key, label: s.text, swatch: s.colour || undefined, sub: s.type })));
  const plateOpts = $derived(plates.map((p) => ({ value: String(p.index), label: `Plate ${p.index}${p.name ? ' · ' + p.name : ''}` })));

  function slotOf(f) { return slots.find((s) => s.key === slotFor[f.slot_id]) || null; }
  function presetOf(f) {
    const picked = presetPick[f.slot_id] && filaments.find((p) => keyOf(p) === presetPick[f.slot_id]);
    if (picked) return picked;
    const slot = slotOf(f);
    return slot ? presetForSlot(slot, filaments, presets.filament) : presetForType(f.type, filaments);
  }

  let dialogEl = $state(null);

  onMount(async () => {
    // Focus the dialog so Escape closes it straight away, without a click inside first.
    dialogEl?.focus();
    try {
      const [cats, pr, spools, pl, info] = await Promise.all([
        api.slicerPresets(),
        api.slicerPrinters(),
        api.loadedSpools().catch(() => ({ printers: [] })),
        api.libraryPlates(file.id).catch(() => null),
        api.slicerInfo().catch(() => null)
      ]);
      presets = flattenPresets(cats);
      orcaCloudStatus = cats?.orca_cloud_status || null;
      farmPrinters = pr?.printers || [];
      skipped = pr?.skipped || [];
      loaded = Object.fromEntries((spools?.printers || []).map((p) => [p.id, p]));
      plates = pl?.plates || [];
      embeddedProcess = pl?.embedded_process || null;
      desktopOpen = Boolean(info?.desktop_open);
      plateId = plates[0]?.index || 1;
      const first = printerOpts.find((o) => !o.disabled);
      await loadPlate();
      if (first) await choosePrinter(first.value);
    } catch (e) {
      err = e.message || 'could not load the slicer presets';
    } finally {
      loading = false;
    }
  });

  async function loadPlate() {
    filsLoading = true;
    try {
      const r = await api.libraryFilaments(file.id, plates.length > 1 && !allPlates ? plateId : null);
      const list = r?.filaments || [];
      plateFils = list.length ? list : [{ slot_id: 1, type: '', color: '', used_in_plate: true }];
    } catch {
      plateFils = [{ slot_id: 1, type: '', color: '', used_in_plate: true }];
    } finally {
      filsLoading = false;
    }
    slotFor = defaultSlots(usedFils, slots);
    presetPick = {};
  }

  async function choosePrinter(id) {
    selPrinter = id;
    nozzle = null;
    const fp = farmPrinters.find((p) => String(p.id) === id);
    if (fp) {
      try {
        const st = await api.printerStatus(fp.id);
        nozzle = st?.nozzles?.[0]?.nozzle_diameter || st?.nozzle_diameter || null;
      } catch { nozzle = null; }
    }
    resetForPrinter();
  }
  function resetForPrinter() {
    selProfile = profiles[0] ? keyOf(profiles[0]) : '';
    pickProcess();
    bed = defaultPlate(farmPrinter, isProject);
    slotFor = defaultSlots(usedFils, slots);
    presetPick = {};
  }
  function pickProcess() {
    const dp = defaultProcess(processes, embeddedProcess);
    selProcess = dp ? keyOf(dp) : '';
  }

  async function choosePlate(v) { plateId = Number(v); await loadPlate(); }

  async function openInDesktop() {
    opening = true; err = null;
    try {
      const r = await api.desktopOpen(file.id, file.name);
      const name = r?.sent || file.name;
      onclose();
      window.location.href = '/open/orcaslicer?sent=' + encodeURIComponent(name);
    } catch (e) { err = e.message || 'could not send it to OrcaSlicer'; }
    finally { opening = false; }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ref = (p) => ({ source: p.source, id: p.id });

  function body() {
    if (!farmPrinter || !profile) throw new Error('Choose a printer.');
    const proc = processes.find((p) => keyOf(p) === selProcess);
    if (!proc) throw new Error('Choose a process.');
    const fil = [];
    const colours = [];
    for (const f of plateFils) {
      const used = f.used_in_plate !== false;
      const p = used ? presetOf(f) : (presetForType(f.type, filaments) || presetOf(usedFils[0] || f));
      if (!p) throw new Error(`No filament preset fits ${f.type || 'filament ' + f.slot_id} on this printer.`);
      fil.push(ref(p));
      const slot = used ? slotOf(f) : null;
      colours.push(slot?.colour || hexColour(f.color) || '');
    }
    return {
      printer_preset: ref(profile),
      process_preset: ref(proc),
      filament_preset: fil[0],
      filament_presets: fil,
      filament_colours: colours,
      ...(asksPlate(sys) && bed ? { bed_type: bed } : {}),
      ...(plates.length > 1 ? { plate: plateId } : {})
    };
  }

  // One slice job, followed to its end: the job's result, or null when the engine started no job to follow.
  async function sliceOne(b) {
    const started = await api.slice(file.id, b);
    const jobId = started?.job_id;
    if (!jobId) return null;
    progress = null;
    for (let i = 0; i < 300; i++) { // ~10 min ceiling at 2s
      await sleep(2000);
      let job;
      try { job = await api.sliceJob(jobId); } catch { continue; }
      if (typeof job?.progress === 'number') progress = Math.round(job.progress);
      if (job?.status === 'completed') return job.result;
      if (job?.status === 'failed') throw new Error(job.error_detail || job.error_status || 'slicing failed');
    }
    throw new Error('slicing is taking long, check the library shortly');
  }

  async function doSlice() {
    slicing = true; err = null; msg = null; progress = null;
    try {
      const request = body();
      const extra = beforeSlice ? ((await beforeSlice(farmPrinter)) || {}) : {};
      const req = { ...request, ...(extraBody || {}), ...extra };
      if (allPlates && plates.length > 1) {
        const ids = [];
        for (const [i, p] of plates.entries()) {
          msg = `Slicing plate ${p.index}, ${i + 1} of ${plates.length}`;
          const r = await sliceOne({ ...req, plate: p.index });
          if (r?.library_file_id) ids.push(r.library_file_id);
        }
        msg = `Sliced ${ids.length} plate${ids.length === 1 ? '' : 's'} for ${farmPrinter.name}.`;
        ondone?.({ libraryFileId: ids[0] ?? null, libraryFileIds: ids, printerId: farmPrinter.id, queued: false });
        return;
      }
      msg = 'Slicing';
      const result = await sliceOne(req);
      if (!result) { msg = 'Slicing started, the G-code will appear in your library shortly.'; ondone?.({ libraryFileId: null, printerId: farmPrinter.id, queued: false }); return; }
      const newId = result.library_file_id;
      let queued = false;
      if (queueOption && addQueue) {
        msg = 'Sliced, adding to the print queue';
        const q = await api.addToQueue([newId], farmPrinter.id);
        if (q?.errors?.length) throw new Error(q.errors[0].error ? `Sliced, but not added to the queue: ${q.errors[0].error}` : 'Sliced, but could not add it to the queue');
        queued = true;
        msg = `Sliced and added to the print queue for ${farmPrinter.name}.`;
      } else {
        msg = 'Sliced. The G-code is in your library.';
      }
      ondone?.({ libraryFileId: newId, libraryFileIds: [newId], printerId: farmPrinter.id, queued });
    } catch (e) {
      err = e.message || 'The slicer gave no reason'; msg = null;
    } finally {
      slicing = false; progress = null;
    }
  }
</script>

<div class="overlay" role="presentation" onclick={() => { if (!slicing) onclose(); }}>
  <div class="dialog card" role="dialog" aria-modal="true" aria-label="Slice {file.name}" tabindex="-1" bind:this={dialogEl}
    onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Escape' && !slicing) onclose(); }}>
    <div class="dhead">
      <div><span class="eyebrow">OrcaSlicer</span><h3>{title || `Slice “${file.name}”`}</h3></div>
      <button class="btn btn-ghost btn-sm" onclick={onclose} disabled={slicing} aria-label="Close"><Icon name="x" size={16} /></button>
    </div>

    {#if loading}
      <p class="muted">Loading your printers and presets</p>
    {:else}
      {#if orcaCloudStatus && orcaCloudStatus !== 'ok'}
        <p class="note">
          Your own OrcaSlicer printers and presets show here once the farm is signed in to your Orca Cloud account,
          the one your OrcaSlicer desktop uses. <a href={settingsLink(basePath, 'accounts', 'orca-cloud')}>Connect Orca Cloud</a>
        </p>
      {/if}

      {#if note}<p class="note">{note}</p>{/if}
      {#if allPlates && plates.length > 1}
        <p class="muted hint">All {plates.length} plates are sliced, each into its own file.</p>
      {:else if plates.length > 1}
        <div class="field">
          <label for="sd-plate">Plate</label>
          <PresetSelect id="sd-plate" options={plateOpts} value={String(plateId)} searchable={false} onchange={choosePlate} disabled={slicing} />
        </div>
      {/if}

      <div class="field">
        <label for="sd-printer">Printer</label>
        <PresetSelect id="sd-printer" options={printerOpts} value={selPrinter} placeholder="Choose a printer" searchable={false}
          onchange={choosePrinter} disabled={slicing} />
        {#if farmPrinters.length === 0 && skipped.length === 0}
          <p class="muted hint">No printers to slice for yet.</p>
        {/if}
        {#if farmPrinter && profiles.length === 1 && profile}
          <p class="muted hint">Slices as {profile.name}{nozzle ? `, the ${nozzle} mm nozzle ${farmPrinter.name} reports` : ''}.</p>
        {/if}
      </div>

      {#if profiles.length > 1}
        <div class="field">
          <label for="sd-profile">Printer profile</label>
          <PresetSelect id="sd-profile" options={profileOpts} bind:value={selProfile} searchable={false}
            onchange={() => { pickProcess(); presetPick = {}; }} disabled={slicing} />
        </div>
      {/if}

      {#if farmPrinter}
        <div class="field">
          <label for="sd-process">Process</label>
          <PresetSelect id="sd-process" options={processOpts} bind:value={selProcess} placeholder="Search processes" disabled={slicing} />
          {#if processes.length === 0}<p class="err hint">No process fits {profile?.name || 'this printer'}.</p>{/if}
        </div>

        {#if asksPlate(sys)}
          <div class="field">
            <label for="sd-bed">Build plate on the printer</label>
            <PresetSelect id="sd-bed" options={platesFor(isProject).map(([value, label]) => ({ value, label }))} bind:value={bed} searchable={false} disabled={slicing} />
            <p class="muted hint">It sets how hot the bed gets. Print on the plate you choose here.</p>
          </div>
        {/if}

        <div class="field">
          <span class="lbl-row">{allPlates && plates.length > 1 ? 'Filaments in this project' : 'Filaments on this plate'}</span>
          {#if filsLoading}
            <p class="muted hint">Reading the plate</p>
          {:else}
            {#if slots.length === 0}
              <p class="muted hint">{farmPrinter.name} does not report the filament it has loaded, so choose a filament preset for each.</p>
            {/if}
            <div class="frows">
              {#each usedFils as f (f.slot_id)}
                <div class="frow">
                  <div class="fsrc" title="The plate's filament {f.slot_id}">
                    <span class="sw" style="background:{hexColour(f.color) || 'transparent'}"></span>
                    <span>{f.type || 'Filament'} <span class="muted">#{f.slot_id}</span></span>
                  </div>
                  <span class="arrow" aria-hidden="true">→</span>
                  <div class="fdst">
                    {#if slots.length}
                      <PresetSelect id="sd-slot-{f.slot_id}" options={slotOpts} value={slotFor[f.slot_id] || ''} searchable={false}
                        placeholder="Choose a loaded filament" disabled={slicing}
                        onchange={(v) => { slotFor = { ...slotFor, [f.slot_id]: v }; const { [f.slot_id]: _, ...rest } = presetPick; presetPick = rest; }} />
                    {/if}
                    <PresetSelect id="sd-fil-{f.slot_id}" options={filamentOpts} value={presetOf(f) ? keyOf(presetOf(f)) : ''}
                      placeholder="Search filament presets" disabled={slicing}
                      onchange={(v) => (presetPick = { ...presetPick, [f.slot_id]: v })} />
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}

      {#if queueOption}
        <label class="q-opt">
          <input type="checkbox" bind:checked={addQueue} disabled={slicing} />
          <span>Add to the print queue for {farmPrinter?.name || 'this printer'} when slicing finishes</span>
        </label>
      {/if}
      {#if slicing && progress != null}
        <div class="bar"><div class="fill" style="width:{progress}%"></div></div>
      {/if}
      {#if err}<p class="err">{err}</p>{/if}
      {#if msg}<p class="ok-msg">{msg}{#if slicing && progress != null} {progress}%{/if}</p>{/if}
      <div class="flex gap dactions">
        <button class="btn btn-primary" onclick={doSlice} disabled={slicing || !farmPrinter || !selProcess}>
          {slicing ? 'Slicing' : (queueOption && addQueue ? 'Slice & queue' : 'Slice')}
        </button>
        {#if showOpenInOrca && desktopOpen}
          <button class="btn" onclick={openInDesktop} disabled={slicing || opening} data-testid="open-in-orcaslicer">
            <Icon name="external" size={15} />{opening ? 'Opening' : 'Open in OrcaSlicer'}
          </button>
        {/if}
        <button class="btn btn-ghost" onclick={onclose} disabled={slicing}>Cancel</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .overlay { position: fixed; inset: 0; background: rgba(5, 8, 12, 0.66); backdrop-filter: blur(3px); display: grid; place-items: center; z-index: 100; padding: 1.5rem; overflow: auto; }
  .dialog { width: 100%; max-width: 600px; padding: 1.5rem; max-height: calc(100vh - 3rem); overflow-y: auto; }
  .dhead { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem; }
  .dhead h3 { margin: 0.2rem 0 0; font-size: 1.1rem; word-break: break-word; }
  .hint { font-size: 0.8rem; margin: 0.3rem 0 0; }
  .note { font-size: 0.85rem; padding: 0.6rem 0.8rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface-3); color: var(--ophq-text-2); }
  .lbl-row { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); margin-bottom: 6px; font-weight: 500; }
  .frows { display: flex; flex-direction: column; gap: 0.7rem; }
  .frow { display: grid; grid-template-columns: 7.5rem 1rem 1fr; gap: 0.5rem; align-items: start; }
  .fsrc { display: flex; align-items: center; gap: 0.45rem; min-height: 38px; font-size: 0.88rem; }
  .fdst { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
  .arrow { min-height: 38px; display: grid; place-items: center; color: var(--ophq-muted); }
  .sw { width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.35); flex: 0 0 auto; }
  .q-opt { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; margin: 0.4rem 0; }
  .err { color: var(--ophq-danger); font-size: 0.9rem; white-space: pre-line; }
  .ok-msg { color: var(--ophq-success); font-size: 0.9rem; }
  .bar { height: 8px; background: var(--ophq-bg-2); border: 1px solid var(--ophq-border); border-radius: 999px; overflow: hidden; margin: 0.6rem 0 0.2rem; }
  .fill { height: 100%; background: linear-gradient(90deg, var(--ophq-primary), var(--ophq-primary-2)); transition: width 0.4s ease; }
  .dactions { margin-top: 1rem; flex-wrap: wrap; }
  @media (max-width: 560px) { .frow { grid-template-columns: 1fr; } .arrow { display: none; } }
</style>
