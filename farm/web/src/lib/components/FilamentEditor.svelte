<script>
  // One filament: who makes it, what it is, and the print settings that differ from the slicer's own for that material.
  // An empty box keeps the slicer's value, which stands in it in gray.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import Icon from './AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { short, fullName, valueOf, setValue, ownCount, placeholder, body } from '#lib/filaments.js';

  let { info, start, saved = null, onsaved = () => {}, onclose = () => {}, ondelete = null } = $props();
  // The parent mounts a new editor for every filament, so what it was opened with is taken once.
  // svelte-ignore state_referenced_locally
  let form = $state(start);
  let at = $state('');            // '' = all printers, else a model
  let hf = $state(false);
  let defaults = $state(null);
  let busy = $state(false);
  let error = $state(null);

  const models = $derived(info.printers.map((p) => p.model));
  const printer = $derived(info.printers.find((p) => p.model === at));
  const canHf = $derived(at ? !!printer?.high_flow : info.printers.some((p) => p.high_flow));
  const bases = $derived(info.bases.filter((b) => !form.type || b.type === form.type || b.type.split('-')[0] === form.type.split('-')[0]));
  const makers = $derived([...new Set(info.filaments.map((f) => f.vendor))].sort());
  const groups = $derived(info.groups.map((g) => ({ ...g, fields: info.fields.filter((f) => f.group === g.id) })));
  // The bed's fields come in pairs: the first layer and the others.
  const plates = (fields) => fields.filter((f) => !f.key.endsWith('_initial_layer') && fields.some((x) => x.key === f.key + '_initial_layer')).map((f) => ({ label: f.label, keys: [f.key + '_initial_layer', f.key], unit: f.unit }));
  const loose = (fields) => fields.filter((f) => !f.key.endsWith('_initial_layer') && !fields.some((x) => x.key === f.key + '_initial_layer'));

  let asked = '';
  async function loadDefaults() {
    if (!form.type) return;
    const key = form.type + '|' + form.base;
    asked = key;
    const d = await api.filamentDefaults(form.type, form.base).catch(() => null);
    if (asked === key) defaults = d;
  }
  onMount(() => {
    if (Object.keys(form.settings.hf || {}).length) hf = true;
    loadDefaults();
  });
  function pickType() { form.base = ''; loadDefaults(); }

  async function save() {
    busy = true; error = null;
    try {
      const f = form.id ? await api.saveFilament(form.id, body(form)) : await api.addFilament(body(form));
      onsaved(f);
    } catch (e) { error = e.message || 'It could not be saved.'; }
    finally { busy = false; }
  }
  const row = (m) => saved?.bambu?.[m];
  const label = { on: ['ok', 'On your account'], theirs: ['ok', 'Already there'], failed: ['warn', 'Not sent'] };
</script>

{#snippet box(f, high = false)}
  <span class="boxed">
    <input class="input" inputmode="decimal" aria-label="{f.label}{high ? ', high flow' : ''}" value={valueOf(form, at, f.key, high)}
           placeholder={String(placeholder(form, defaults, at, f.key, high))} oninput={(e) => setValue(form, at, f.key, e.currentTarget.value.trim(), high)} />
    {#if f.unit}<span class="unit">{f.unit}</span>{/if}
  </span>
{/snippet}

{#snippet field(f)}
  <div class="fld">
    <span class="lbl">{f.label}</span>
    <div class="pair">{@render box(f)}{#if hf && canHf && f.hf}{@render box(f, true)}{/if}</div>
  </div>
{/snippet}

<div class="ed">
  <div class="left">
    <section class="card card-pad">
      <h2>Filament</h2>
      <label class="fld"><span class="lbl">Maker</span><input class="input" list="fil-makers" bind:value={form.vendor} placeholder="Polymaker" maxlength="60" /></label>
      <datalist id="fil-makers">{#each makers as m (m)}<option value={m}></option>{/each}</datalist>
      <label class="fld"><span class="lbl">Name</span><input class="input" bind:value={form.name} placeholder="PolyLite PLA Pro" maxlength="80" /></label>
      <div class="two">
        <label class="fld"><span class="lbl">Material</span>
          <select class="input" bind:value={form.type} onchange={pickType}>{#if !form.type}<option value="">Pick one</option>{/if}{#each info.types as t (t)}<option>{t}</option>{/each}</select></label>
        <label class="fld"><span class="lbl">Starts from</span>
          <select class="input" bind:value={form.base} onchange={loadDefaults}>
            <option value="">{defaults?.base && !form.base ? defaults.base : 'The plain profile'}</option>
            {#each bases as b (b.name)}<option value={b.name}>{b.name}</option>{/each}
            {#if form.base && !bases.some((b) => b.name === form.base)}<option value={form.base}>{form.base}</option>{/if}
          </select></label>
      </div>
      <label class="tick"><input type="checkbox" bind:checked={form.support} /> Support material</label>
      <p class="hint">Shown as <b>{fullName(form.vendor, form.name) || 'its maker and name'}</b> on printer screens and in the slicer.</p>
      {#if form.source}<p class="hint">Read from {form.source.name}{#if form.source.license} ({form.source.license}){/if}.</p>{/if}
    </section>

    <section class="card card-pad">
      <h2>Where it goes</h2>
      <label class="tick"><input type="checkbox" bind:checked={form.to_bambu} disabled={!info.printers.some((p) => p.bambu)} /> Bambu printer screens</label>
      <p class="hint">Sent to your Bambu account for each kind of printer you have. On the printer, press <b>Refresh</b> in the filament list to see it.</p>
      <div class="rows" class:off={!form.to_bambu}>
        {#each info.printers.filter((p) => p.bambu) as p (p.model)}
          <div class="row"><span>{short(p.model)} <span class="muted">{p.count > 1 ? `${p.count} printers` : ''}</span></span>
            {#if !form.to_bambu}<span class="muted">Not sent</span>
            {:else if row(p.model)}<span class="chip {label[row(p.model).state]?.[0]}" title={row(p.model).text || ''}>{label[row(p.model).state]?.[1]}</span>
            {:else}<span class="muted">When you save</span>{/if}</div>
          {#if form.to_bambu && row(p.model)?.text}<p class="why">{row(p.model).text}</p>{/if}
        {/each}
      </div>
      <div class="row top"><span>OpenPrintHQ for the desktop</span><span class="chip ok">System filament</span></div>
      <p class="hint">Listed with the slicer's own filaments for {info.printers.filter((p) => p.sliced).map((p) => short(p.model)).join(', ') || 'your printers'}.</p>
    </section>
  </div>

  <div class="right">
    <div class="bar">
      <div class="ah-seg" role="tablist" aria-label="Printer">
        {#each ['', ...models] as m (m)}
          <button role="tab" aria-selected={at === m} onclick={() => (at = m)}>{m ? short(m) : 'All printers'}{#if m && ownCount(form.printers[m])}<span class="n">{ownCount(form.printers[m])}</span>{/if}</button>
        {/each}
      </div>
      {#if canHf}<label class="tick"><input type="checkbox" bind:checked={hf} /> High-flow nozzles have their own</label>{/if}
    </div>
    <p class="hint lead">{at ? `Only what is different on the ${short(at)}. The rest follows All printers.` : 'Fill in what the maker says. Gray numbers are OrcaSlicer’s own for this material and stay if you leave a box empty.'}</p>

    <div class="cols">
      {#each groups as g (g.id)}
        <section class="card card-pad g-{g.id}">
          <div class="ghead"><h2>{g.label}</h2>{#if hf && canHf && g.fields.some((f) => f.hf)}<span class="muted">Standard, then high flow</span>{/if}</div>
          {#if g.id === 'bed'}
            <div class="plates">
              <span></span><span class="lbl">First layer</span><span class="lbl">Other layers</span>
              {#each plates(g.fields) as p (p.label)}
                <span>{p.label}</span>{#each p.keys as k (k)}{@render box(info.fields.find((f) => f.key === k))}{/each}
              {/each}
              {#each loose(g.fields) as f (f.key)}<span>{f.label}</span><span></span>{@render box(f)}{/each}
            </div>
          {:else if g.id === 'gcode'}
            {#each g.fields as f (f.key)}
              <label class="fld"><span class="lbl">{f.label}</span><textarea class="input code" rows="3" spellcheck="false" value={valueOf(form, at, f.key)}
                placeholder={String(placeholder(form, defaults, at, f.key)).slice(0, 300)} oninput={(e) => setValue(form, at, f.key, e.currentTarget.value)}></textarea></label>
            {/each}
          {:else}
            <div class="fields">{#each g.fields as f (f.key)}{@render field(f)}{/each}</div>
          {/if}
        </section>
      {/each}
    </div>
  </div>
</div>

<div class="foot">
  {#if error}<span class="err" role="alert">{error}</span>{/if}
  {#if ondelete}<button data-needs="control" class="btn btn-danger" onclick={ondelete} disabled={busy}><Icon name="trash" size={16} />Delete</button>{/if}
  <button class="btn" onclick={onclose} disabled={busy}>Cancel</button>
  <button data-needs="control" class="btn btn-primary" onclick={save} disabled={busy || !form.vendor.trim() || !form.name.trim() || !form.type}>{busy ? 'Saving' : form.id ? 'Save' : 'Add filament'}</button>
</div>

<style>
  .ed { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 16px; align-items: start; }
  .left { display: flex; flex-direction: column; gap: 16px; }
  h2 { font: 600 15px var(--ah-font-sans); letter-spacing: -0.01em; margin: 0; }
  .fld { display: flex; flex-direction: column; gap: 5px; margin-top: 12px; min-width: 0; }
  .lbl { font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .tick { display: inline-flex; align-items: center; gap: 8px; font-size: calc(13.5px * var(--ophq-text-scale, 1)); margin-top: 12px; cursor: pointer; }
  .hint { font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); margin: 8px 0 0; line-height: 1.45; }
  .hint b { color: var(--ah-text); font-weight: 600; }
  .rows { margin-top: 8px; }
  .rows.off { opacity: 0.6; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 7px 0; font-size: calc(13.5px * var(--ophq-text-scale, 1)); border-bottom: 1px solid var(--ah-row-line); }
  .row.top { margin-top: 10px; border-bottom: 0; }
  .why { font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 6px 0; color: var(--ah-chip-warn-text, var(--ah-text-2)); }
  .right { min-width: 0; }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .bar .tick { margin: 0; }
  .bar .ah-seg { flex-wrap: wrap; gap: 2px; }
  .bar button { font: 13px var(--ah-font-sans); padding: 5px 12px; border: 0; border-radius: var(--ah-radius-pill); background: none; color: var(--ah-text-2); cursor: pointer; white-space: nowrap; }
  .bar button:hover { color: var(--ah-text); }
  .bar button[aria-selected='true'] { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
  .n { margin-left: 6px; font-size: calc(11px * var(--ophq-text-scale, 1)); opacity: 0.8; }
  .lead { margin: 10px 0 12px; }
  .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto 1fr; gap: 16px; align-items: start; }
  .g-bed { grid-row: span 2; }
  .g-gcode { grid-column: 1 / -1; }
  .ghead { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 0 12px; }
  .pair { display: flex; gap: 6px; }
  .boxed { position: relative; display: block; flex: 1; min-width: 0; }
  .boxed .input { width: 100%; padding-right: 46px; font-variant-numeric: tabular-nums; }
  .pair .boxed + .boxed .input, .pair .boxed:has(+ .boxed) .input { padding-right: 8px; }
  .pair .boxed + .boxed .unit, .pair .boxed:has(+ .boxed) .unit { display: none; }
  .unit { position: absolute; right: 9px; top: 50%; transform: translateY(-50%); font-size: calc(11.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); pointer-events: none; }
  .plates { display: grid; grid-template-columns: minmax(0, 1fr) 92px 92px; gap: 8px 10px; align-items: center; font-size: calc(13.5px * var(--ophq-text-scale, 1)); margin-top: 10px; }
  .code { font: 12.5px/1.5 var(--ah-font-mono); width: 100%; resize: vertical; }
  .foot { position: sticky; bottom: 0; display: flex; justify-content: flex-end; align-items: center; gap: 10px; margin-top: 16px; padding: 12px 16px; border: 1px solid var(--ah-panel-line); border-radius: var(--ah-radius-choice); background: color-mix(in srgb, rgb(from var(--ah-page) calc(r - 3) g calc(b + 3)) 88%, transparent); backdrop-filter: blur(10px); z-index: 5; }
  .err { color: var(--ophq-danger); font-size: calc(13.5px * var(--ophq-text-scale, 1)); margin-right: auto; }
  @media (max-width: 1100px) { .cols { grid-template-columns: 1fr; } .g-bed { grid-row: auto; } }
  @media (max-width: 860px) { .ed { grid-template-columns: 1fr; } }
</style>
