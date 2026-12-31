<script>
  // Where filament is kept: your shelves, cabinets and dry boxes, and the printers' slots. Each has a label to scan.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import Icon from '#lib/components/AppIcon.svelte';
  import EngineError from '#lib/components/EngineError.svelte';
  import FilamentTabs from '#lib/components/FilamentTabs.svelte';
  import LabelDialog from '#lib/components/LabelDialog.svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import { kindName, ownPlaces, parentsFor, PLACE_KINDS, slotGroups } from '#lib/places.js';

  let rows = $state(null), printers = $state(null), error = $state(null), toast = $state(null), timer;
  async function load(quiet = false) {
    if (!quiet) error = null;
    // Without the printers' list no printer counts as gone.
    try { [rows, printers] = await Promise.all([api.spoolLocations().then((l) => l || []), api.printers().catch(() => null)]); }
    catch (e) { if (!quiet) error = e.status === 409 ? 'no-instance' : e.message || 'The farm did not answer.'; }
  }
  onMount(load);
  const mine = $derived(ownPlaces(rows)), groups = $derived(slotGroups(rows, printers || []).map((g) => (printers ? g : { ...g, gone: false })));
  const slots = $derived(groups.filter((g) => !g.gone && g.slots.length)), gone = $derived(groups.filter((g) => g.gone));
  const spools = (n) => `${n} spool${n === 1 ? '' : 's'}`;
  function say(text, bad = false) { toast = { text, kind: bad ? 'err' : 'ok' }; clearTimeout(timer); timer = setTimeout(() => (toast = null), 7000); }

  // { is: 'form' | 'delete' | 'labels' | 'gone', ... }
  let box = $state(null), busy = $state(false), wrong = $state('');
  const close = () => { box = null; wrong = ''; };
  const add = () => (box = { is: 'form', id: null, name: '', kind: 'storage', parent: '', note: '' });
  const edit = (l) => (box = { is: 'form', id: l.id, name: l.name, kind: PLACE_KINDS.some(([k]) => k === l.kind) ? l.kind : 'other', parent: l.depth ? String(l.parent_id) : '', note: l.note || '' });
  async function attempt(fn, done) {
    busy = true; wrong = '';
    try { await fn(); close(); say(done); } catch (e) { wrong = e.message || 'It could not be saved. Try again.'; } finally { busy = false; }
    await load(true);
  }
  function save(e) {
    e?.preventDefault();
    const name = box.name.trim(), body = { name, kind: box.kind, parent_id: box.parent ? Number(box.parent) : null, note: box.note.trim() || null }, id = box.id;
    if (!name) { wrong = 'Give it a name.'; return; }
    attempt(() => (id ? api.savePlace(id, body) : api.addPlace(body)), id ? `${name} is saved.` : `${name} is added. Print its label, or stick a tag on it and link that in the phone app.`);
  }
  const remove = () => { const l = box.l; attempt(() => api.removePlace(l.id), `${l.name} is deleted.`); };
  const clearGone = () => attempt(async () => { for (const g of gone) for (const l of g.all) await api.removePlace(l.id); }, 'The old slots are gone.');
</script>

<PageTitle page="Storage locations" />
<PageHead title="Storage locations">
  {#snippet actions()}
    {#if mine.length}<button class="btn" onclick={() => (box = { is: 'labels', list: mine })}><Icon name="file-text" size={16} />Print all labels</button>{/if}
    <button data-needs="spools" class="btn btn-primary" onclick={add} disabled={!rows}><Icon name="plus" size={16} />Add location</button>
  {/snippet}
  The shelves, cabinets and dry boxes you keep filament in. Scan a spool and then a location with the phone app to put the spool there.
</PageHead>
<FilamentTabs at="locations" />

{#if toast}<div class="toast {toast.kind}" role="status">{toast.text}</div>{/if}

{#if error}<EngineError {error} onretry={() => load()} />
{:else if !rows}<div class="card card-pad muted">Loading</div>
{:else}
  <div class="scroll">
  {#if !mine.length}
    <div class="card card-pad empty"><h3>No locations yet</h3><p class="muted">Add a shelf, a cabinet or a dry box. Name it as you like.</p><button data-needs="spools" class="btn btn-primary" onclick={add}>Add location</button></div>
  {:else}
    <div class="card list">
      <div class="row head"><span>Location</span><span>Kind</span><span class="num">Holds</span><span>Code</span><span></span></div>
      {#each mine as l (l.id)}
        <div class="row" role="group" aria-label={l.name}>
          <span class="name" style="padding-left:{l.depth * 20}px">{l.name}{#if l.note}<small>{l.note}</small>{/if}</span>
          <span>{kindName(l.kind)}</span><span class="num">{spools(l.spool_count || 0)}</span><span class="code">{l.code || ''}</span>
          <span class="acts">
            <button class="btn btn-sm" onclick={() => (box = { is: 'labels', list: [l] })} aria-label="Print the label of {l.name}">Label</button>
            <button data-needs="spools" class="btn btn-sm" onclick={() => edit(l)} aria-label="Edit {l.name}">Edit</button>
            <button data-needs="spools" class="btn btn-sm danger-text" onclick={() => (box = { is: 'delete', l })} aria-label="Delete {l.name}">Delete</button>
          </span>
        </div>
      {/each}
    </div>
  {/if}

  {#if slots.length}
    <h3 class="sub">Printer slots</h3>
    <p class="muted under">The farm makes these. Put a label on each slot. Scan a spool and then the slot to install the spool there.</p>
    <div class="card list">
      {#each slots as g (g.id)}
        <div class="row printer" role="group" aria-label={g.name}>
          <span class="name">{g.name}</span>
          <span class="muted">{g.slots.map((s) => s.name.replace(g.name + ' - ', '')).join(', ')}</span>
          <span class="acts"><button class="btn btn-sm" onclick={() => (box = { is: 'labels', list: g.slots })} aria-label="Print the slot labels of {g.name}">{g.slots.length === 1 ? 'Label' : `${g.slots.length} labels`}</button></span>
        </div>
      {/each}
    </div>
  {/if}
  {#if gone.length}
    <p class="muted under">{gone.map((g) => g.name).join(', ')}: slots of printers that are no longer in the farm. <button data-needs="spools" class="btn btn-sm" onclick={() => (box = { is: 'gone' })}>Remove them</button></p>
  {/if}
  </div>
{/if}

{#snippet foot(label, act, danger = false)}
  <button class="btn btn-ghost" onclick={close} disabled={busy}>Cancel</button><button class="btn {danger ? 'btn-danger' : 'btn-primary'}" onclick={act} disabled={busy}>{busy ? 'Saving' : label}</button>
{/snippet}

{#if box?.is === 'form'}
  <ModalShell title={box.id ? 'Edit location' : 'Add a location'} width="440px" {busy} onclose={close}>
    <form onsubmit={save}>
      <!-- svelte-ignore a11y_autofocus -->
      <div class="field"><label for="pl-n">Name</label><input id="pl-n" maxlength="255" bind:value={box.name} placeholder="Shelf A" autocomplete="off" autofocus /></div>
      <div class="field"><label for="pl-k">Kind</label><select id="pl-k" bind:value={box.kind}>{#each PLACE_KINDS as [v, label] (v)}<option value={v}>{label}</option>{/each}</select></div>
      {#if parentsFor(mine, box.id).length}<div class="field"><label for="pl-p">Inside</label><select id="pl-p" bind:value={box.parent}><option value="">Nothing, it stands by itself</option>{#each parentsFor(mine, box.id) as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}</select></div>{/if}
      <div class="field"><label for="pl-o">Note</label><input id="pl-o" maxlength="500" bind:value={box.note} /></div>
      <button type="submit" hidden aria-hidden="true" tabindex="-1"></button>
    </form>
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot(box.id ? 'Save' : 'Add', save)}{/snippet}
  </ModalShell>
{:else if box?.is === 'delete'}
  <ModalShell title="Delete {box.l.name}?" width="440px" {busy} onclose={close}>
    {#if box.l.spool_count}
      <p>It holds {spools(box.l.spool_count)}. Move {box.l.spool_count === 1 ? 'it' : 'them'} to another location first.</p>
    {:else}
      <p>Its label and tags stop working. What is inside it stays, on its own. Sensors set up at this location are deleted too.</p>
      {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {/if}
    {#snippet footer()}{#if box.l.spool_count}<button class="btn" onclick={close}>OK</button>{:else}{@render foot('Delete', remove, true)}{/if}{/snippet}
  </ModalShell>
{:else if box?.is === 'gone'}
  <ModalShell title="Remove the old slots?" width="440px" {busy} onclose={close}>
    <p>{gone.map((g) => g.name).join(', ')}. Labels you printed for them stop working. Your spools stay.</p>
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    {#snippet footer()}{@render foot('Remove', clearGone, true)}{/snippet}
  </ModalShell>
{:else if box?.is === 'labels'}
  <LabelDialog kind="location" spools={box.list} onclose={close} ondone={(text) => { close(); if (text) say(text); }} />
{/if}

<style>
  .scroll { overflow: auto; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 0.7rem; }
  .list { padding: 4px 6px 6px; flex: none; }
  .row { display: grid; grid-template-columns: minmax(160px, 1.6fr) minmax(130px, 1fr) 90px 90px 230px; gap: 16px; align-items: center; padding: 9px 12px; border-bottom: 1px solid var(--ah-row-line); font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .row.printer { grid-template-columns: minmax(120px, 0.6fr) 2fr auto; }
  .row:last-child { border-bottom: 0; } .head { font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .name { font-weight: 500; overflow-wrap: anywhere; } small { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 400; color: var(--ah-text-2); }
  .num { text-align: right; font-variant-numeric: tabular-nums; } .code { font-family: var(--ah-font-mono, monospace); font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .acts { display: flex; justify-content: flex-end; gap: 5px; }
  .danger-text, .err { color: var(--ophq-danger); }
  .sub { margin: 0.8rem 0 0; } .under { margin: 0; font-size: 0.88rem; }
  .empty { text-align: center; padding: 2.4rem; flex: none; } .empty .btn { margin-top: 0.8rem; }
  .toast { padding: 0.7rem 1rem; border-radius: var(--ah-radius-btn-sm); font-size: 0.9rem; border: 1px solid; flex: none; }
  .toast.ok { color: var(--ophq-success); } .toast.err { color: var(--ophq-danger); }
  @media (max-width: 780px) { .row, .row.printer { grid-template-columns: 1fr 1fr; } .head { display: none; } .num { text-align: left; } .acts { grid-column: 1 / -1; justify-content: flex-start; } }
</style>
