<script>
  // Labels for spools or locations (kind), drawn by the hub: any size, as a PDF with one label on each page or as pictures for a label
  // maker, or straight to a label printer the hub knows.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { LABEL_SIZES, LABELS_AT_ONCE, labelFormat, labelParts, labelUrl } from '#lib/labels.js';
  let { spools, kind = 'spool', onclose = () => {}, ondone = () => {} } = $props();
  const M = '/api/mobile/v1/labels';
  const KEEP = 'ophq.labels';
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(KEEP) || '{}'); } catch { /* none kept */ }
  let size = $state(kept.size || '62x29'), w = $state(kept.w || 50), h = $state(kept.h || 30), as = $state(kept.as || 'pdf'), copies = $state(1);
  let printers = $state([]), printer = $state(''), address = $state(null), typed = $state(''), noPreview = $state(false), busy = $state(false), err = $state('');
  const ids = $derived(spools.map((s) => s.id));
  const parts = $derived(labelParts(ids));
  const format = $derived(labelFormat(size, w, h, as));
  const preview = $derived(size === 'sheet' ? labelUrl(ids.slice(0, 1), 'png_62x29', 1, kind) : labelFormat(size, w, h, 'png') ? labelUrl(ids.slice(0, 1), labelFormat(size, w, h, 'png'), 1, kind) + '&v=' + encodeURIComponent(address?.address || '') : null);
  $effect(() => { preview; noPreview = false; });
  async function hub(path, o = {}) {
    const r = await fetch(M + path, { credentials: 'include', headers: { accept: 'application/json', 'content-type': 'application/json' }, ...o });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(typeof d.detail === 'string' ? d.detail : 'The hub did not answer.'), { status: r.status });
    return d;
  }
  onMount(async () => {
    try { address = await hub('/address'); typed = address.address; } catch { address = null; err = 'Labels are drawn by the hub, and it did not answer.'; }
    try { printers = ((await hub('/printers')).printers || []).filter((p) => p.id != null); } catch { printers = []; }
  });
  async function lead() {
    busy = true; err = '';
    try { address = await hub('/address', { method: 'PUT', body: JSON.stringify({ address: typed.trim() || null }) }); typed = address.address; }
    catch (e) { err = e.status === 403 ? 'Only someone who may change settings can choose this address.' : e.message; } finally { busy = false; }
  }
  async function go() {
    err = '';
    try { localStorage.setItem(KEEP, JSON.stringify({ size, w, h, as })); } catch { /* private window */ }
    if (!printer) { window.open(labelUrl(ids, format, copies, kind), '_blank', 'noopener'); ondone(null); return; }
    busy = true;
    let sent = 0;
    try {
      for (const part of parts) sent += (await hub('', { method: 'POST', body: JSON.stringify({ targets: part.map((id) => ({ kind, id })), format: 'printer', printer_id: Number(printer), copies }) })).printed;
      ondone(`${sent} label${sent === 1 ? '' : 's'} sent to the label printer.`);
    } catch (e) { err = sent ? `${sent} labels were sent, then it stopped: ${e.message}` : e.message; } finally { busy = false; }
  }
</script>

<ModalShell title="Print {spools.length === 1 ? 'a label' : spools.length + ' labels'}" width="620px" {busy} {onclose}>
  <div class="two">
    <div class="form">
      {#if printers.length}<label>Where<select class="input" bind:value={printer}><option value="">A file</option>{#each printers as p (p.id)}<option value={String(p.id)}>{p.name} ({p.tape})</option>{/each}</select></label>{/if}
      {#if !printer}
        <label>Label size<select class="input" bind:value={size}>{#each LABEL_SIZES as [v, l] (v)}<option value={v}>{l}</option>{/each}</select></label>
        {#if size === 'own'}<div class="pair"><label>Width (mm)<input class="input" type="number" min="12" max="210" step="0.5" bind:value={w} /></label><label>Height (mm)<input class="input" type="number" min="12" max="210" step="0.5" bind:value={h} /></label></div>
          {#if !format}<p class="err">Each side is 12 to 210 mm.</p>{/if}{/if}
        {#if size !== 'sheet'}<label>File<select class="input" bind:value={as}><option value="pdf">PDF, one label on each page</option><option value="png">Picture, 300 DPI PNG</option></select></label>{/if}
      {/if}
      <label>Copies of each<input class="input" type="number" min="1" max="20" bind:value={copies} /></label>
    </div>
    <div class="see">{#if preview && !printer && !noPreview}<img src={preview} alt="How the label of {spools[0].name} looks" onerror={() => (noPreview = true)} />{/if}</div>
  </div>
  {#if address}
    <label class="lead">The code leads to<span><input class="input" bind:value={typed} placeholder={address.own} />{#if typed.trim() !== address.address}<button class="btn btn-sm" onclick={lead} disabled={busy}>Use this address</button>{/if}</span></label>
    <p class="muted">Pick an address your phone can reach. Labels you already printed keep theirs, and the app reads them all.</p>
  {/if}
  {#if !printer && format && parts.length > 1}<p class="muted">One file holds {LABELS_AT_ONCE} labels, so these are {parts.length} files. Open them one by one:
    {#each parts as part, i}{i ? ', ' : ' '}<a href={labelUrl(part, format, copies, kind)} target="_blank" rel="noopener">labels {i * LABELS_AT_ONCE + 1} to {i * LABELS_AT_ONCE + part.length}</a>{/each}.</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}<button class="btn btn-ghost" onclick={onclose}>Cancel</button>{#if printer || parts.length < 2}<button class="btn btn-primary" onclick={go} disabled={busy || (!printer && !format)}>{printer ? 'Print' : 'Open the file'}</button>{/if}{/snippet}
</ModalShell>

<style>
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: start; } .form { display: grid; gap: 0.7rem; }
  label { display: grid; gap: 0.3rem; font-size: 0.8rem; } .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .see { display: grid; place-items: center; min-height: 150px; border-radius: 12px; background: rgb(0 0 0 / 0.18); padding: 0.8rem; }
  .see img { max-width: 100%; max-height: 220px; border-radius: 4px; background: #fff; }
  .lead { margin-top: 1rem; } .lead span { display: flex; gap: 0.5rem; } .lead .input { flex: 1; } .muted { font-size: 0.75rem; margin: 0.35rem 0 0; }
  .err { color: var(--ah-bad, #ff9c9c); font-size: 0.8rem; margin: 0.5rem 0 0; }
  @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }
</style>
