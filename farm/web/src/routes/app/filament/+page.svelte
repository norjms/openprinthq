<script>
  // The spools: found, sorted, picked, and changed one by one or many at once.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '#lib/base.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import FilamentTabs from '#lib/components/FilamentTabs.svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import SpoolForm from '#lib/components/SpoolForm.svelte';
  import LabelDialog from '#lib/components/LabelDialog.svelte';
  import SpoolImport from '#lib/components/SpoolImport.svelte';
  import PresetPick from '#lib/components/PresetPick.svelte';
  import { hubArchiveRule, hubSpoolOpen, hubSpools } from '#lib/hubSpools.js';
  import { loadHubNav } from '#lib/hubnav.js';
  import { branding } from '#lib/stores/appearance.js';
  import { can } from '#lib/rights.js';
  import { ownPlaces, placeToStart } from '#lib/places.js';
  import { moneySign } from '#lib/money.js';
  import { spoolSlotLabel, spoolSlotOptions } from '#lib/spoolSlots.js';
  import { fmtWeight, nextOrder, readOrder, sortRows } from '#lib/queueTable.js';
  import { savedOrder, saveOrder } from '#lib/tableOrder.js';
  import { ago, findSpools, isEmpty, SPOOL_SORTS, spoolRows, toCsv, weighed, whyNot } from '#lib/spools.js';

  let loading = $state(true), error = $state(null), toast = $state(null);
  let backend = $state(null);      // { mode: 'spoolman' | 'internal' } from the control plane
  let all = $state([]), printers = $state([]), assignments = $state([]);
  let sym = $state('$'), gfBase = $state(''), fromHub = $state(false);

  async function load(quiet = false) {
    if (!quiet) { loading = true; error = null; }
    try {
      // The first visit after an update brings the farm's Spoolman up and moves the spools into it.
      if (!backend) backend = await api.filamentBackend().catch(() => ({ mode: 'internal' }));
      const [eng, me, spools, ps, slots] = await Promise.all([api.engineSettings().catch(() => null), api.myInstance().catch(() => null), api.allSpools(), api.printers().catch(() => []), api.slotAssignments().catch(() => [])]);
      sym = moneySign(eng?.currency); gfBase = me?.genfilamentApi || '';
      all = spoolRows(spools); printers = ps || []; assignments = slots || [];
      picked = picked.filter((id) => all.some((s) => s.id === id));
    } catch (e) { if (!quiet) error = e.status === 409 ? 'no-instance' : e.message || 'The farm did not answer.'; }
    finally { loading = false; }
    marks();
  }
  // Which rolls are still in their bag: the hub works it out and keeps who opened one.
  let sealed = $state([]);
  async function marks() { sealed = await hubSpools().catch(() => sealed); }
  const opened = (s) => run(() => hubSpoolOpen(s.id), `${s.name} is open now.`);
  // Used-up spools go to the archive by themselves: a rule the hub keeps, off until someone turns it on.
  let rule = $state(null);
  async function setRule(change) {
    const was = rule; rule = { ...rule, ...change };
    try { rule = await hubArchiveRule(change); say(!rule.on ? 'Used-up spools stay in stock until you archive them.' : `Spools with ${rule.g} g or less go to the archive within a few minutes, unless a printer has them loaded.`); }
    catch (e) { rule = was; say(e.message, true); }
  }
  onMount(async () => {
    load();
    hubArchiveRule().then((r) => (rule = r)).catch(() => {});
    try { fromHub = !!(await loadHubNav())?.fromHub; } catch { /* a farm without a hub */ }
    order = readOrder(await savedOrder('spools', fromHub), SPOOL_SORTS);
  });
  let timer;
  function say(text, bad = false) { toast = { text, kind: bad ? 'err' : 'ok' }; clearTimeout(timer); timer = setTimeout(() => (toast = null), 7000); }
  /** Do it, say so, and read the spools again. */
  async function run(fn, done) {
    try { await fn(); if (done) say(done); await load(true); return true; } catch (e) { say(e.message || 'That did not work.', true); return false; }
  }

  // ---- the table ----
  let q = $state(''), material = $state(''), brand = $state(''), archived = $state(false), order = $state([]), picked = $state([]), menu = $state(null);
  const stock = $derived(all.filter((s) => s.archived === archived));
  const found = $derived(findSpools(stock, { q, material, brand }));
  const rows = $derived(sortRows(found, order, SPOOL_SORTS, (a, b) => b.id - a.id));
  const kinds = (k) => [...new Set(stock.map((s) => s[k]).filter(Boolean))].sort();
  const COLUMNS = [['spool', 'Spool'], ['color', 'Color'], ['left', 'Left'], ['location', 'Where'], ['dried', 'Dried'], ['price', 'Per kg', 'num'], ['value', 'Value', 'num']];
  const sorted = (by) => order.find((o) => o.by === by);
  function sortBy(ev, by) { order = nextOrder(order, by, ev.shiftKey); saveOrder('spools', order, fromHub); }
  const money = (v) => (v == null ? '' : sym + v.toFixed(2));
  const sum = $derived({ n: found.length, g: found.reduce((a, s) => a + (s.remaining || 0), 0), value: found.some((s) => s.value != null) ? found.reduce((a, s) => a + (s.value || 0), 0) : null });
  const emptyOnes = $derived(archived ? [] : stock.filter((s) => isEmpty(s) && !bindings(s).length));

  const chosen = $derived(all.filter((s) => picked.includes(s.id)));
  const allPicked = $derived(rows.length > 0 && rows.every((s) => picked.includes(s.id)));
  const pick = (id) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const pickAll = () => (picked = allPicked ? [] : rows.map((s) => s.id));
  function show(old) { archived = old; picked = []; }
  function openMenu(ev, s) {
    const b = ev.currentTarget.getBoundingClientRect();
    menu = menu?.id === s.id ? null : { id: s.id, right: innerWidth - b.right, ...(b.bottom > innerHeight - 330 ? { bottom: innerHeight - b.top + 4 } : { top: b.bottom + 4 }) };
  }

  // ---- which spool feeds which printer ----
  const bindings = (s) => assignments.filter((a) => (a.spoolman_spool_id ?? a.spool_id) === s.id);
  const printer = (id) => printers.find((p) => p.id === id);
  const slotName = (a) => `${printer(a.printer_id)?.name || 'Printer ' + a.printer_id}, ${spoolSlotLabel(printer(a.printer_id), a.ams_id, a.tray_id)}`;
  const slots = (id) => spoolSlotOptions(printer(Number(id)));
  function openLoad(s) { const p = printers[0]; box = { is: 'load', s, printer: p ? String(p.id) : '', slot: p ? slots(p.id)[0]?.v : '' }; }

  // ---- windows: { is: 'form' | 'import' | 'weigh' | 'load' | 'preset' | 'store' | 'refill' | 'delete', ... } ----
  let box = $state(null), busy = $state(false), wrong = $state('');
  const close = () => { box = null; wrong = ''; };
  async function doBox(fn, done) {
    busy = true; wrong = '';
    try { await fn(); close(); say(done); await load(true); } catch (e) { wrong = e.message || 'It could not be saved. Try again.'; load(true); } finally { busy = false; }
  }
  const scale = $derived(box?.is === 'weigh' ? weighed(box.s, box.gross, box.tare) : null);
  const saveWeight = () => doBox(() => {
    const c = {};
    if (Number(box.tare) !== box.s.tare) c.core_weight = Math.round(Number(box.tare));
    // More than the spool held: it was fuller than its label says.
    if (scale.left > box.s.total) c.label_weight = Math.round(scale.left);
    return api.updateSpool(box.s.id, { ...c, weight_used: Math.max(0, (c.label_weight ?? box.s.total ?? 1000) - scale.left) });
  }, `${box.s.name}: ${Math.round(scale.left)} g left.`);
  const today = () => new Date().toISOString().slice(0, 19);
  const refill = () => doBox(() => api.updateSpool(box.s.id, { label_weight: Math.max(1, Math.round(Number(box.grams) || 1000)), weight_used: 0, ...(box.price !== '' ? { cost_per_kg: Number(box.price) } : {}), ...(box.dry ? {} : { last_dried_at: null }) }), `${box.s.name} is full again. Its label stays good.`);
  const load1 = () => { const [ams, tray] = box.slot.split(':').map(Number); return doBox(() => api.assignSpool(box.s.id, Number(box.printer), ams, tray), `${box.s.name} feeds ${printer(Number(box.printer))?.name} now.`); };
  const setPreset = (p) => doBox(() => api.updateSpool(box.s.id, { slicer_filament: p?.filament_id || '', slicer_filament_name: p?.name || '' }), p ? `${box.s.name} uses the preset ${p.name}.` : 'The preset link is gone.');

  // ---- put away: into one of your storage locations, and out of the printer when it was in one ----
  // from: the slot whose Remove was pressed, for one spool. The spool leaves every slot it is listed in: it can be in one place only.
  let places = $state(null);
  async function openStore(list, from = null) {
    places = null; wrong = '';
    box = { is: 'store', list, from, to: null, kept: '', out: true };
    const mine = box;
    try {
      const got = await api.spoolLocations();
      if (box !== mine) return;
      if (from) Object.assign(box, placeToStart(got, list[0].location));
      places = ownPlaces(got);
    } catch (e) { if (box === mine) wrong = `Your storage locations could not be read. Close this and try again. ${e.message || ''}`; }
  }
  const store = () => {
    const { list, to, out, from } = box, slots = out ? list.flatMap(bindings) : [], one = list.length === 1;
    return doBox(async () => {
      if (!from || to !== (list[0].location || '')) {
        const { errors } = await api.spoolsBulk('update', list.map((s) => s.id), { storage_location: to }).catch((e) => { if (from) return { errors: [{ detail: e.message }] }; throw e; });
        if (errors.length) throw new Error(`${from ? 'The location could not be saved, so the spool was not removed.' : `${errors.length} of ${list.length} could not be moved.`} ${whyNot(errors[0].detail)}`);
      }
      for (const a of slots) await api.unassignSpool(a).catch((e) => { throw new Error(`${to ? `The location is ${to} now, but ` : ''}${one ? 'the spool is' : 'not all spools are out: one is'} still listed in ${slotName(a)}. Try again. ${e.message || ''}`); });
      picked = [];
    }, from ? `${names(list)} is out of ${slotName(from)}${to ? ` and in ${to}` : ''}.` : to ? `${names(list)} ${one ? 'is' : 'are'} in ${to}.` : `${names(list)}: no storage location.`);
  };

  const names = (list) => (list.length === 1 ? list[0].name : `${list.length} spools`);
  async function many(action, list, update, done) {
    let left = 0, why = '';
    const ok = await run(async () => { const { errors } = await api.spoolsBulk(action, list.map((s) => s.id), update); left = errors.length; why = whyNot(errors[0]?.detail); });
    if (!ok) return;
    if (left) say(`${list.length - left} of ${list.length} done. ${why}`, true); else say(done);
    picked = [];
  }
  const archive = (list) => many('archive', list, undefined, `${names(list)} ${list.length === 1 ? 'is' : 'are'} in the archive.`);
  const restore = (list) => many('restore', list, undefined, `${names(list)} ${list.length === 1 ? 'is' : 'are'} back in stock.`);
  const dried = (list) => many('update', list, { last_dried_at: today() }, `${names(list)}: dried today.`);
  async function remove() { const list = box.list; close(); await many('delete', list, undefined, `${names(list)} deleted.`); }

  // ---- on paper, and in a file ----
  let sheet = $state(false);
  function printList() { sheet = true; setTimeout(() => window.print(), 60); }
  const label = (list) => (box = { is: 'labels', list });
  function exportCsv() {
    const url = URL.createObjectURL(new Blob([toCsv(chosen.length ? chosen : rows)], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `spools-${new Date().toISOString().slice(0, 10)}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
</script>

<svelte:window onafterprint={() => { sheet = false; }} onclick={(e) => { if (menu && !e.target.closest?.('[aria-haspopup="menu"]')) menu = null; }} onkeydown={(e) => { if (e.key === 'Escape') menu = null; }} />
<PageTitle page="Filament" />

<div class="page no-print">
<PageHead title="Filament">
  {#snippet actions()}
    <button class="btn" onclick={() => printList()} disabled={!rows.length} title="Print the list as it is shown"><Icon name="file-text" size={16} />Print list</button>
    <button class="btn" onclick={exportCsv} disabled={!rows.length} title="A CSV file of the selected spools, or of all shown">Export</button>
    <button data-needs="spools" class="btn" onclick={() => (box = { is: 'import' })} title="Add spools from a CSV file">Import</button>
    <button data-needs="spools" class="btn btn-primary" onclick={() => (box = { is: 'form', mode: 'add', spools: [] })}><Icon name="plus" size={16} />Add spool</button>
  {/snippet}
  {sum.n} spool{sum.n === 1 ? '' : 's'}, {(sum.g / 1000).toFixed(2)} kg{sum.value != null ? `, worth ${money(sum.value)}` : ''}{backend?.mode === 'spoolman' ? ', kept in Spoolman' : ''}.
</PageHead>
<FilamentTabs at="spools" />

{#if toast}<div class="toast {toast.kind}" role="status">{toast.text}</div>{/if}

{#if loading}
  <div class="card card-pad muted">{backend ? 'Loading spools' : 'Setting up your filament inventory'}</div>
{:else if error === 'no-instance'}
  <div class="card card-pad"><p class="muted">Set up the farm from the <a href="{basePath}/app">overview</a> first.</p></div>
{:else if error}
  <EngineError {error} onretry={() => load()} />
  {#if /Spoolman/.test(error)}<p class="muted">Prints that end while Spoolman is away are taken off their spools once it is back.</p>{/if}
{:else}
  <div class="bar">
    <input class="input find" type="search" bind:value={q} placeholder="Search name, color, place, note" aria-label="Search spools" />
    <select class="input" bind:value={material} aria-label="Material"><option value="">All materials</option>{#each kinds('material') as m}<option>{m}</option>{/each}</select>
    <select class="input" bind:value={brand} aria-label="Maker"><option value="">All makers</option>{#each kinds('brand') as m}<option>{m}</option>{/each}</select>
    <div class="ah-seg" role="group" aria-label="Which spools">
      <button aria-pressed={!archived} class={{ on: !archived }} onclick={() => show(false)}>In stock</button><button aria-pressed={archived} class={{ on: archived }} onclick={() => show(true)}>Archive</button>
    </div>
    {#if emptyOnes.length}<button data-needs="spools" class="btn btn-sm" onclick={() => archive(emptyOnes)}>Archive {emptyOnes.length} empty</button>{/if}
  </div>
  {#if rule}
    <div class="rule muted" data-needs="owner">
      <label><input type="checkbox" checked={rule.on} onchange={(e) => setRule({ on: e.currentTarget.checked })} /> Archive a spool by itself when this much or less is left:</label>
      <input class="input" type="number" min="0" max="200" step="1" value={rule.g} aria-label="Grams left at which a spool is archived"
        onchange={(e) => { const g = Number(e.currentTarget.value); if (e.currentTarget.value !== '' && g >= 0 && g <= 200) setRule({ g }); else e.currentTarget.value = rule.g; }} /> g
    </div>
  {/if}

  {#if chosen.length}
    <div class="card picks" data-testid="picked">
      <b>{chosen.length} selected</b>
      {#if !archived}
        <button data-needs="spools" class="btn btn-sm btn-primary" onclick={() => (box = { is: 'form', mode: chosen.length === 1 ? 'edit' : 'several', spools: chosen })}>Change</button>
        <button data-needs="spools" class="btn btn-sm" onclick={() => openStore(chosen)}>Put in storage</button>
        <button data-needs="spools" class="btn btn-sm" onclick={() => dried(chosen)}>Dried today</button>
        <button class="btn btn-sm" onclick={() => label(chosen)}>Labels</button>
        <button data-needs="spools" class="btn btn-sm" onclick={() => archive(chosen)}>Archive</button>
      {:else}<button data-needs="spools" class="btn btn-sm btn-primary" onclick={() => restore(chosen)}>Put back in stock</button>{/if}
      <button data-needs="spools" class="btn btn-sm danger-text" onclick={() => (box = { is: 'delete', list: chosen })}>Delete</button>
      <button class="btn btn-sm btn-ghost" onclick={() => (picked = [])}>Clear</button>
    </div>
  {/if}

  {#if !rows.length}
    <div class="card card-pad empty">
      {#if q || material || brand}<p class="muted">No spool fits that.</p><button class="btn btn-sm" onclick={() => { q = material = brand = ''; }}>Show all</button>
      {:else if archived}<p class="muted">The archive is empty. Spools you have used up go here.</p>
      {:else}<h3>No spools yet</h3><p class="muted">Add your filament here. What a print uses is taken off by itself, and its cost is counted.</p>{/if}
    </div>
  {:else}
    <div class="card list" onscroll={() => (menu = null)}>
      <div class="row head">
        <input type="checkbox" checked={allPicked} onchange={pickAll} aria-label="Select all shown" />
        {#each COLUMNS as [by, label, cls] (by)}
          <button class="th {cls || ''}" data-col={by} onclick={(e) => sortBy(e, by)} title="Sort by this. Hold Shift to add it to the sorting." aria-label="{label}{sorted(by) ? (sorted(by).down ? ', sorted down' : ', sorted up') : ''}">
            {label}{#if sorted(by)}<Icon name={sorted(by).down ? 'down' : 'up'} size={12} />{#if order.length > 1}<sup>{order.indexOf(sorted(by)) + 1}</sup>{/if}{/if}</button>
        {/each}
        <span></span>
      </div>
      {#each rows as s (s.id)}
        <div class={['row', { picked: picked.includes(s.id) }]} role="group" aria-label="{s.name}{s.colorName ? ', ' + s.colorName : ''}">
          <input type="checkbox" checked={picked.includes(s.id)} onchange={() => pick(s.id)} aria-label="Select {s.name} {s.colorName}" />
          <span class="name">{s.name}<small>#{s.id}{s.presetName ? ` · ${s.presetName}` : ''}</small>{#if s.note}<small class="note">{s.note}</small>{/if}</span>
          <span class="col"><i style="background:{s.color || 'transparent'}"></i>{s.colorName}</span>
          <span class="left">
            {#if s.remaining != null}<span>{s.remaining ? fmtWeight(s.remaining) : 'Empty'}{#if s.total && s.remaining}<small>{' '}of {fmtWeight(s.total)}</small>{/if}{#if sealed.includes(s.id)}<small class="sealed">Sealed</small>{/if}</span>
              {#if s.pct != null}<span class="meter"><span class={{ low: s.pct <= 15 }} style="width:{s.pct}%"></span></span>{/if}{/if}
          </span>
          <span>{#each bindings(s) as a}<small class="on">{slotName(a)}{#if $can.spools}<button class="out" onclick={() => openStore([s], a)} aria-label="Remove from {slotName(a)}">Remove</button>{/if}</small>{/each}{#if s.location && bindings(s).length}<small>Kept in {s.location}</small>{:else}{s.location}{/if}</span>
          <span title={s.driedTemp ? `${s.driedTemp} °C${s.driedHours ? `, ${s.driedHours} hours` : ''}` : undefined}>{ago(s.dried)}</span>
          <span class="num">{money(s.costPerKg)}</span>
          <span class="num">{money(s.value)}</span>
          <span class="acts">
            {#if !s.archived}<button data-needs="spools" class="btn btn-sm" onclick={() => (box = { is: 'form', mode: 'edit', spools: [s] })}>Edit</button>
            {:else}<button data-needs="spools" class="btn btn-sm" onclick={() => restore([s])}>Put back</button>{/if}
            <button class="ib" onclick={(e) => openMenu(e, s)} aria-label="More for {s.name} {s.colorName}" aria-haspopup="menu" aria-expanded={menu?.id === s.id}><Icon name="dots" size={14} /></button>
          </span>
        </div>
        {#if menu?.id === s.id}
          <div class="menu" role="menu" style="right:{menu.right}px;{menu.top != null ? `top:${menu.top}px` : `bottom:${menu.bottom}px`}">
            {#if !s.archived}
              <button data-needs="spools" role="menuitem" onclick={() => (box = { is: 'weigh', s, gross: '', tare: s.tare ?? 250 })}>Weigh with the reel on</button>
              <button data-needs="spools" role="menuitem" onclick={() => dried([s])}>Dried today</button>
              <button data-needs="spools" role="menuitem" onclick={() => (box = { is: 'refill', s, grams: s.total ?? 1000, price: s.costPerKg ?? '', dry: false })}>Put a refill on this reel</button>
              {#if printers.length}<button data-needs="spools" role="menuitem" onclick={() => openLoad(s)}>Say where it is loaded</button>{/if}
              <button data-needs="spools" role="menuitem" onclick={() => openStore([s])}>Put in a storage location</button>
              {#if gfBase}<button data-needs="spools" role="menuitem" onclick={() => (box = { is: 'preset', s })}>Slicer preset</button>{/if}
            {/if}
            {#if sealed.includes(s.id)}<button data-needs="spools" role="menuitem" onclick={() => opened(s)}>I opened this roll</button>{/if}
            <button role="menuitem" onclick={() => label([s])}>Print label</button>
            {#if !s.archived}<button data-needs="spools" role="menuitem" onclick={() => archive([s])}>Archive</button>{/if}
            <button data-needs="spools" role="menuitem" class="danger-text" onclick={() => (box = { is: 'delete', list: [s] })}>Delete</button>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
{/if}
</div>

{#snippet foot(label, act, off = false, danger = false)}
  <button class="btn btn-ghost" onclick={close} disabled={busy}>Cancel</button><button class="btn {danger ? 'btn-danger' : 'btn-primary'}" onclick={act} disabled={busy || off}>{busy ? 'Saving' : label}</button>
{/snippet}

{#if box?.is === 'form'}
  <SpoolForm mode={box.mode} spools={box.spools} {all} {sym} {gfBase} {fromHub} onclose={close} ondone={async (text, bad) => { close(); picked = []; say(text, bad); await load(true); }} />
{:else if box?.is === 'import'}
  <SpoolImport onclose={close} ondone={async (text, bad, stay) => { if (!stay) close(); say(text, bad); await load(true); }} />
{:else if box?.is === 'labels'}
  <LabelDialog spools={box.list} onclose={close} ondone={(text) => { close(); if (text) say(text); }} />
{:else if box?.is === 'weigh'}
  <ModalShell title="Weigh with the reel on" subtitle="{box.s.name} {box.s.colorName}" width="420px" {busy} onclose={close}>
    <div class="two">
      <div class="field"><label for="w-g">On the scale (g)</label><input id="w-g" type="number" min="0" bind:value={box.gross} /></div>
      <div class="field"><label for="w-t">Empty reel (g)</label><input id="w-t" type="number" min="0" bind:value={box.tare} /></div>
    </div>
    {#if scale}<p>{scale.light ? 'That is lighter than the empty reel, so it counts as empty.' : `${Math.round(scale.left)} g of filament.`}{scale.over ? ` The spool held ${box.s.total} g. Check the reel's weight.` : ''}</p>{/if}
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot('Save', saveWeight, !scale)}{/snippet}
  </ModalShell>
{:else if box?.is === 'refill'}
  <ModalShell title="Put a refill on this reel" subtitle="{box.s.name} {box.s.colorName}" width="440px" {busy} onclose={close}>
    <p class="muted">For the same filament without a reel. The spool counts as full again and keeps its number, so its label and tag stay good.</p>
    <div class="two">
      <div class="field"><label for="r-g">Filament in the refill (g)</label><input id="r-g" type="number" min="1" bind:value={box.grams} /></div>
      <div class="field"><label for="r-p">Price per kg ({sym.trim()})</label><input id="r-p" type="number" min="0" step="0.01" bind:value={box.price} /></div>
    </div>
    <label class="check"><input type="checkbox" bind:checked={box.dry} /> Keep the date it was dried</label>
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot('It is full again', refill)}{/snippet}
  </ModalShell>
{:else if box?.is === 'load'}
  <ModalShell title="Where is it loaded?" subtitle="{box.s.name} {box.s.colorName}" width="420px" {busy} onclose={close}>
    <div class="field"><label for="l-p">Printer</label><select id="l-p" bind:value={box.printer} onchange={() => (box.slot = slots(box.printer)[0]?.v || '')}>{#each printers as p}<option value={String(p.id)}>{p.name}</option>{/each}</select></div>
    <div class="field"><label for="l-s">Slot</label><select id="l-s" bind:value={box.slot}>{#each slots(box.printer) as o}<option value={o.v}>{o.l}</option>{/each}</select></div>
    <p class="muted">Prints from this slot are taken off this spool. Bambu spools with a tag are found by themselves. This doesn't move any filament.</p>
    {#if /^prusa/i.test(printer(Number(box.printer))?.connection_type || '')}<p class="muted">A print started on the printer itself or from PrusaSlicer is counted when it is over, from the file on the printer's USB stick. Leave the stick in until then.</p>{/if}
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot('Save', load1, !box.slot)}{/snippet}
  </ModalShell>
{:else if box?.is === 'store'}
  <ModalShell title={box.from ? `Remove from ${slotName(box.from)}` : 'Put in a storage location'} subtitle={box.list.length === 1 ? `${box.list[0].name} ${box.list[0].colorName}` : `${box.list.length} spools`} width="420px" {busy} onclose={close}>
    {#if places && !places.length && !box.kept}<p>You have no storage locations yet. <a href="{basePath}/app/filament/locations">Add one</a></p>
    {:else}
      <div class="field"><label for="st-p">{box.from ? 'Where does it go?' : 'Location'}</label><select id="st-p" bind:value={box.to} disabled={!places}><option value={null} disabled>{places ? 'Choose one' : wrong ? 'Not available' : 'Loading'}</option>{#if box.kept}<option value={box.kept}>{box.kept}</option>{/if}{#each places || [] as p (p.id)}<option value={p.name}>{'\u2003'.repeat(p.depth)}{p.name}</option>{/each}<option value="">{box.from ? 'No storage location' : 'None, clear it'}</option></select></div>
    {/if}
    {#if box.from}
      {@const also = bindings(box.list[0]).map(slotName).filter((n) => n !== slotName(box.from))}
      {#if also.length}<p>It is also listed in {also.join(' and ')}, and comes out of there too.</p>{/if}
      <p class="muted">Prints from that slot no longer count against this spool. This doesn't move any filament.</p>
    {:else if box.list.some((s) => bindings(s).length)}<label class="check"><input type="checkbox" bind:checked={box.out} /> Take {box.list.length === 1 ? 'it' : 'them'} out of {[...new Set(box.list.flatMap(bindings).map(slotName))].join('; ')}</label>{/if}
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot(box.from ? 'Remove' : 'Save', store, !places || box.to == null)}{/snippet}
  </ModalShell>
{:else if box?.is === 'preset'}
  <ModalShell title="Slicer preset" subtitle="{box.s.name} {box.s.colorName}" width="480px" {busy} onclose={close}>
    <p class="muted">A printer slot this spool is loaded in uses the preset. Maker, color and weight stay as they are.</p>
    <PresetPick {gfBase} disabled={busy} chosen={box.s.presetId ? { name: box.s.presetName || box.s.presetId } : null} onpick={setPreset} onclear={() => setPreset(null)} />
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
  </ModalShell>
{:else if box?.is === 'delete'}
  <ModalShell title="Delete {names(box.list)}?" width="440px" onclose={close}>
    <p>This can't be undone, and the history of what was printed from {box.list.length === 1 ? 'it' : 'them'} goes too. The archive takes a spool out of the way and keeps its history.</p>
    {#if box.list.some((s) => bindings(s).length)}<p class="err">{box.list.length === 1 ? 'It is' : 'Some are'} loaded in a printer.</p>{/if}
    {#snippet footer()}<button class="btn btn-ghost" onclick={close}>Cancel</button>{#if !archived}<button class="btn" onclick={() => { const l = box.list; close(); archive(l); }}>Archive instead</button>{/if}<button class="btn btn-danger" onclick={remove}>Delete</button>{/snippet}
  </ModalShell>
{/if}

{#if sheet}
  <div class="paper">
    <h1>Filament</h1>
    <p>{$branding.siteName}, {new Date().toLocaleDateString()}. {sum.n} spools, {(sum.g / 1000).toFixed(2)} kg{sum.value != null ? `, ${money(sum.value)}` : ''}</p>
    <table>
      <thead><tr><th>#</th><th>Spool</th><th>Color</th><th>Left</th><th>Where</th><th>Dried</th><th>Per kg</th><th>Counted</th></tr></thead>
      <tbody>{#each rows as s (s.id)}<tr><td>{s.id}</td><td>{s.name}</td><td><i style="background:{s.color || 'transparent'}"></i> {s.colorName}</td><td>{s.remaining ?? ''} g</td><td>{bindings(s).map(slotName).join('; ') || s.location}</td><td>{s.dried ? s.dried.slice(0, 10) : ''}</td><td>{money(s.costPerKg)}</td><td></td></tr>{/each}</tbody>
    </table>
  </div>
{/if}

<style>
  .rule { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 12px; font-size: 0.88rem; }
  .rule label { display: flex; align-items: center; gap: 8px; }
  .rule .input { width: 5rem; }
  .page { display: contents; }
  .bar { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; flex: none; }
  .bar .input { width: auto; } .bar .find { flex: 1 1 240px; max-width: 380px; }
  .bar .ah-seg button { all: unset; cursor: pointer; font-size: calc(13px * var(--ophq-text-scale, 1)); padding: 5px 14px; border-radius: var(--ah-radius-pill); color: var(--ah-text-2); }
  .bar .ah-seg .on { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
  .picks { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; padding: 10px 14px; flex: none; }
  .danger-text { color: var(--ophq-danger); }
  .list { overflow: auto; padding: 4px 6px 6px; flex: 1 1 auto; min-height: 220px; }
  .row { display: grid; grid-template-columns: 22px minmax(170px, 1.5fr) minmax(110px, 0.9fr) 130px minmax(120px, 1.1fr) 100px 72px 72px 104px; gap: 14px; align-items: center; padding: 10px 12px; border-bottom: 1px solid var(--ah-row-line); font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .row:last-child { border-bottom: 0; }
  .row.picked { background: var(--ah-glass); }
  .head { position: sticky; top: -4px; z-index: 2; background: var(--ah-solid-panel); font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); border-radius: 10px 10px 0 0; }
  .th { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 0.25rem; }
  .th:hover { color: var(--ah-text); } .th:focus-visible { box-shadow: var(--ah-focus); border-radius: 4px; }
  .num { text-align: right; justify-content: flex-end; font-variant-numeric: tabular-nums; }
  .name { font-weight: 500; overflow-wrap: anywhere; }
  small { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 400; color: var(--ah-text-2); }
  .left .sealed { margin-left: 0.5rem; padding: 0.05rem 0.4rem; border: 1px solid currentColor; border-radius: 999px; font-size: 0.65rem; }
  .left small { display: inline; white-space: pre; }
  .note { border-left: 2px solid var(--ah-accent); padding-left: 0.4rem; margin-top: 2px; }
  .on { color: var(--ah-text); }
  .out { all: unset; cursor: pointer; margin-left: 0.5rem; padding: 2px 0; color: var(--ah-accent); text-decoration: underline; text-underline-offset: 2px; }
  .out:hover { color: var(--ah-text); } .out:focus-visible { box-shadow: var(--ah-focus); border-radius: 4px; }
  .col { display: flex; align-items: center; gap: 0.5rem; }
  .col i, td i { width: 16px; height: 16px; border-radius: 50%; border: 1px solid var(--ah-field-line); flex: none; display: inline-block; }
  .meter { display: block; height: 5px; margin-top: 5px; border-radius: 3px; background: var(--ah-row-line); overflow: hidden; }
  .meter span { display: block; height: 100%; background: var(--ah-accent); } .meter .low { background: var(--ophq-warn, #ffb74d); }
  .acts { display: flex; justify-content: flex-end; gap: 5px; }
  .ib { all: unset; box-sizing: border-box; cursor: pointer; display: grid; place-items: center; width: 32px; height: 32px; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  .ib:hover { background: var(--ah-glass); } .ib:focus-visible { box-shadow: var(--ah-focus); }
  .menu { position: fixed; z-index: 40; min-width: 210px; padding: 6px; display: flex; flex-direction: column; background: var(--ah-solid-panel); border: 1px solid var(--ah-field-line); border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,0.35); }
  .menu button { all: unset; cursor: pointer; padding: 8px 10px; border-radius: 8px; font-size: calc(13.5px * var(--ophq-text-scale, 1)); }
  .menu button:hover, .menu button:focus-visible { background: var(--ah-glass); } .menu .danger-text { color: var(--ophq-danger); }
  .empty { text-align: center; padding: 2.4rem; } .empty .btn { margin-top: 0.8rem; }
  .toast { padding: 0.7rem 1rem; border-radius: var(--ah-radius-btn-sm); font-size: 0.9rem; border: 1px solid; flex: none; }
  .toast.ok { color: var(--ophq-success); } .toast.err, .err { color: var(--ophq-danger); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 1rem; }
  .check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; }
  @media (max-width: 1100px) { .row { grid-template-columns: 22px minmax(150px, 1.4fr) minmax(90px, 0.8fr) 110px minmax(100px, 1fr) 90px 100px; gap: 10px; } .row > .num, .row > :global(.num) { display: none; } }
  @media (max-width: 780px) {
    .row { grid-template-columns: 22px 1fr auto; row-gap: 0.4rem; } .row:not(.head) > :nth-child(n + 3):not(.acts) { grid-column: 2 / -1; } .row:not(.head) > .acts { grid-row: 1; grid-column: 3; }
    .head { display: flex; flex-wrap: wrap; }
  }
  /* What goes on paper: hidden on the screen, alone on the page when printing. */
  .paper { display: none; }
  @media print {
    :global(.side) { display: none !important; } :global(.shell) * { visibility: hidden !important; }
    .paper, .paper * { visibility: visible !important; } .paper { display: block !important; position: absolute; inset: 0 auto auto 0; width: 100%; color: #111; background: #fff; }
    .no-print { display: none !important; } @page { margin: 1cm; }
    h1 { font-size: 16pt; margin: 0; } p { font-size: 9pt; margin: 2mm 0 4mm; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; } th { text-align: left; } th, td { border-bottom: 0.2mm solid #999; padding: 1.4mm 1mm; } thead { display: table-header-group; } tr { break-inside: avoid; }
    td i { width: 3.4mm; height: 3.4mm; border: 0.2mm solid #333; print-color-adjust: exact; -webkit-print-color-adjust: exact; } td:last-child { min-width: 22mm; }
  }
</style>
