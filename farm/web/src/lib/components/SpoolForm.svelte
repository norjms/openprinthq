<script>
  // Add a spool, change one, or change several at once (only the fields that are filled in are changed).
  // A new one can start from a GenFilament preset, or from the open SpoolmanDB list through the hub.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PresetPick from '#lib/components/PresetPick.svelte';
  import { added, changes, emptyForm, formOf, usualPrice, whyNot } from '#lib/spools.js';

  /** mode: 'add' | 'edit' | 'several'; spools: the ones to change; all: every spool, for the lists and the usual price;
   *  ondone(text) after saving. gfBase: GenFilament's address, '' for none. */
  let { mode, spools = [], all = [], sym = '$', gfBase = '', fromHub = false, onclose = () => {}, ondone = async () => {} } = $props();
  const MATERIALS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PC', 'PA', 'PVA', 'HIPS', 'PLA-CF', 'PETG-CF', 'PA-CF', 'PA-GF'];
  // svelte-ignore state_referenced_locally
  const several = mode === 'several', add = mode === 'add';
  // svelte-ignore state_referenced_locally
  const was = mode === 'edit' ? formOf(spools[0]) : emptyForm();
  let f = $state(add ? { ...was, material: 'PLA', color: '#1f9d55', label_weight: 1000 } : { ...was });
  let qty = $state(1), preset = $state(null), busy = $state(false), err = $state(''), places = $state([]);
  let q = $state(''), found = $state(null), looking = $state(false), noList = $state(false), timer;
  const uniq = (k) => [...new Set(all.map((s) => s[k]).filter(Boolean))].sort();
  const usual = $derived(add ? usualPrice(all, f.brand, f.material) : null);

  onMount(async () => { places = ((await api.spoolLocations().catch(() => [])) || []).filter((l) => l.printer_id == null).map((l) => l.name || l.location_name || l); });

  // SpoolmanDB (MIT), read by the hub once a day.
  function look() {
    clearTimeout(timer); found = null;
    if (q.trim().length < 3) return;
    timer = setTimeout(async () => {
      looking = true;
      try { const r = await fetch('/api/mobile/v1/filaments?q=' + encodeURIComponent(q.trim()), { credentials: 'include', headers: { accept: 'application/json' } }); const d = r.ok ? await r.json() : { catalog_ok: false }; noList = d.catalog_ok === false; found = (d.filaments || []).filter((x) => x.source === 'catalog'); }
      catch { found = []; noList = true; } finally { looking = false; }
    }, 300);
  }
  function take(x) {
    f.brand = x.vendor || ''; f.material = x.material || f.material; f.color_name = x.name || ''; if (x.color_hex) f.color = '#' + String(x.color_hex).replace('#', '');
    if (x.weight_g) f.label_weight = Math.round(x.weight_g);
    if (x.spool_weight_g) f.core_weight = Math.round(x.spool_weight_g);
    q = ''; found = null;
  }
  // One maker in the inventory per maker; the sub-brand and series go into the type.
  function fromPreset(p) {
    const sp = p.specs || {}, plain = (x) => !x || ['basic', 'standard', 'none'].includes(String(x).toLowerCase());
    preset = { id: p.filament_id, name: p.name };
    f.brand = p.vendor || p.brand || ''; f.material = p.material_type || sp.filament_type || f.material;
    f.subtype = [p.sub_brand, plain(p.series) ? '' : p.series].filter(Boolean).join(' ');
    if (Number(sp.filament_cost_estimate) > 0) f.cost_per_kg = Number(sp.filament_cost_estimate);
    const c = (p.colors || [])[0];
    if (c) { if (c.name) f.color_name = c.name; if (c.hex) f.color = c.hex; }
  }

  async function save(e) {
    e.preventDefault();
    busy = true; err = '';
    try {
      const c = changes(f, was, spools[0]?.total ?? null);
      if (add) {
        if (!c.material) { err = 'Say which material it is.'; return; }
        if (c.cost_per_kg == null && usual != null) c.cost_per_kg = usual;
        const dried = c.last_dried_at; delete c.last_dried_at;
        if (preset) { c.slicer_filament = preset.id; c.slicer_filament_name = preset.name; }
        const n = Math.max(1, Math.min(50, Math.round(Number(qty) || 1)));
        const made = n > 1 ? await api.addSpoolsBulk(c, n) : await api.addSpool(c);
        const { spools: news, text, bad } = added(made, n), ids = news.map((s) => s?.id).filter(Boolean);
        if (dried && ids.length) await api.spoolsBulk('update', ids, { last_dried_at: dried });
        await ondone(text, bad);
      } else if (!Object.keys(c).length) { onclose(); }
      else if (several) {
        const { errors } = await api.spoolsBulk('update', spools.map((s) => s.id), c);
        await ondone(errors.length ? `Changed ${spools.length - errors.length} of ${spools.length} spools. ${whyNot(errors[0].detail)}` : `Changed ${spools.length} spools.`, errors.length > 0);
      } else { await api.updateSpool(spools[0].id, c); await ondone('Saved.'); }
    } catch (x) { err = x.message || 'It could not be saved. Try again.'; } finally { busy = false; }
  }
  // svelte-ignore state_referenced_locally
  const title = add ? 'Add spool' : several ? `Change ${spools.length} spools` : 'Edit spool';
</script>

<ModalShell {title} subtitle={several ? 'Only what you fill in is changed.' : add ? '' : `#${spools[0].id}`} width="640px" {busy} {onclose}>
  <form id="spool-form" onsubmit={save}>
    {#if add && (gfBase || fromHub)}
      <div class="start">
        {#if fromHub}
          <div class="field"><label for="sf-find">Find it in SpoolmanDB</label>
            <input id="sf-find" bind:value={q} oninput={look} placeholder="Maker, material or color" autocomplete="off" />
            {#if looking}<span class="hint">Looking</span>{:else if found}
              <ul class="found">{#each found.slice(0, 12) as x}<li><button type="button" onclick={() => take(x)}><i style="background:#{String(x.color_hex || 'cccccc').replace('#', '')}"></i><span>{x.vendor} {x.material} {x.name}</span><span class="hint">{x.weight_g ? `${Math.round(x.weight_g)} g` : ''}</span></button></li>{:else}<li class="hint">{noList ? 'The list could not be read just now. Fill it in below.' : 'Nothing found. Fill it in below.'}</li>{/each}</ul>
            {/if}
          </div>
        {/if}
        {#if gfBase}<div class="field"><span class="lab">GenFilament preset</span><PresetPick {gfBase} chosen={preset} onpick={fromPreset} onclear={() => (preset = null)} /></div>{/if}
      </div>
    {/if}
    <div class="three">
      <div class="field"><label for="sf-mat">Material</label><input id="sf-mat" list="sf-mats" maxlength="64" bind:value={f.material} required={!several} /><datalist id="sf-mats">{#each [...new Set([...uniq('material'), ...MATERIALS])] as m}<option value={m}></option>{/each}</datalist></div>
      <div class="field"><label for="sf-sub">Type</label><input id="sf-sub" maxlength="64" bind:value={f.subtype} placeholder="Matte, Silk" /></div>
      <div class="field"><label for="sf-brand">Maker</label><input id="sf-brand" list="sf-brands" maxlength="128" bind:value={f.brand} /><datalist id="sf-brands">{#each uniq('brand') as m}<option value={m}></option>{/each}</datalist></div>
      <div class="field"><label for="sf-cn">Color name</label><input id="sf-cn" maxlength="64" bind:value={f.color_name} /></div>
      <div class="field"><label for="sf-col">Color</label>
        {#if several && !f.color}<button type="button" class="btn" onclick={() => (f.color = '#1f9d55')}>Change</button>{:else}<input id="sf-col" type="color" bind:value={f.color} />{/if}</div>
      <div class="field"><label for="sf-loc">Location</label><input id="sf-loc" list="sf-locs" maxlength="255" bind:value={f.storage_location} /><datalist id="sf-locs">{#each [...new Set([...places, ...uniq('location')])] as l}<option value={l}></option>{/each}</datalist></div>
      <div class="field"><label for="sf-w">Filament when full (g)</label><input id="sf-w" type="number" min="1" max="100000" bind:value={f.label_weight} /></div>
      {#if !several}<div class="field"><label for="sf-left">Filament left (g)</label><input id="sf-left" type="number" min="0" max={f.label_weight || undefined} bind:value={f.left} placeholder={add ? 'Full' : ''} /></div>{/if}
      <div class="field"><label for="sf-t">Empty reel (g)</label><input id="sf-t" type="number" min="0" max="10000" bind:value={f.core_weight} placeholder={add ? 'As its filament' : ''} /></div>
      <div class="field"><label for="sf-p">Price per kg ({sym.trim()})</label><input id="sf-p" type="number" min="0" step="0.01" bind:value={f.cost_per_kg} placeholder={usual != null ? `${usual}, as the last one` : ''} /></div>
      <div class="field"><label for="sf-d">Last dried</label><input id="sf-d" type="date" bind:value={f.dried} /></div>
      {#if add}<div class="field"><label for="sf-q">How many</label><input id="sf-q" type="number" min="1" max="50" bind:value={qty} /></div>{/if}
    </div>
    <div class="field"><label for="sf-n">Note</label><input id="sf-n" maxlength="1000" bind:value={f.note} /></div>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </form>
  {#snippet footer()}
    <button class="btn btn-ghost" onclick={onclose} disabled={busy}>Cancel</button>
    <button class="btn btn-primary" form="spool-form" disabled={busy}>{busy ? 'Saving' : add ? (qty > 1 ? `Add ${qty} spools` : 'Add spool') : 'Save'}</button>
  {/snippet}
</ModalShell>

<style>
  .three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 1rem; }
  .start { padding-bottom: 0.6rem; margin-bottom: 0.8rem; border-bottom: 1px solid var(--ah-row-line); }
  .lab { display: block; font-size: 0.8rem; margin-bottom: 0.3rem; }
  .hint { font-size: 0.8rem; color: var(--ophq-text-2); }
  input[type='color'] { height: 38px; padding: 3px; }
  .found { list-style: none; margin: 0.3rem 0 0; padding: 0; max-height: 190px; overflow-y: auto; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  .found li { padding: 0.1rem; }
  .found li.hint { padding: 0.5rem 0.7rem; }
  .found button { all: unset; box-sizing: border-box; width: 100%; cursor: pointer; display: flex; align-items: center; gap: 0.6rem; padding: 0.4rem 0.6rem; border-radius: 6px; font-size: 0.88rem; }
  .found button:hover, .found button:focus-visible { background: var(--ah-glass); }
  .found button span:nth-child(2) { flex: 1; }
  .found i { width: 14px; height: 14px; border-radius: 50%; border: 1px solid var(--ah-field-line); }
  .err { color: var(--ophq-danger); font-size: 0.88rem; }
  @media (max-width: 620px) { .three { grid-template-columns: 1fr 1fr; } }
</style>
