<script>
  // An OpenSCAD script's own settings, with the model beside them. It is made again a moment after a change; keeping it
  // adds an STL to the model's files.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { toast } from '#lib/toast.svelte.js';
  import StlView from '#lib/StlView.svelte';
  let { file, onclose, onsaved } = $props();
  let d = $state(null), problem = $state(''), values = $state({}), stl = $state.raw(null), size = $state(null);
  let making = $state(false), keeping = $state(false), name = $state('');
  let timer, asked = 0;
  const stem = $derived(file.filename.replace(/\.scad$/i, ''));
  const groups = $derived.by(() => { const out = new Map(); for (const p of d?.params || []) { const g = p.group || ''; if (!out.has(g)) out.set(g, []); out.get(g).push(p); } return [...out]; });
  const own = (p) => (Array.isArray(p.value) ? [...p.value] : p.value);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changed = $derived((d?.params || []).filter((p) => !same(values[p.name], p.value)));
  const sent = () => Object.fromEntries(changed.map((p) => [p.name, $state.snapshot(values[p.name])]));
  const whole = $derived(changed.every((p) => (Array.isArray(p.value) ? values[p.name].every((x) => typeof x === 'number') : typeof p.value !== 'number' || typeof values[p.name] === 'number')));

  onMount(() => {
    api.get(`/api/files/${file.id}/adjust`).then((r) => { values = Object.fromEntries(r.params.map((p) => [p.name, own(p)])); d = r; if (r.ready) make(); })
      .catch((e) => { problem = e.message; });
    return () => { clearTimeout(timer); asked++; };
  });
  async function post(path, body) {
    const r = await fetch(`/api/files/${file.id}/adjust${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'The model could not be made. Try again.');
    return r;
  }
  async function make() {
    const n = ++asked;
    making = true; problem = '';
    try {
      const bytes = await (await post('/preview', { values: sent() })).arrayBuffer();
      if (n === asked) stl = bytes;
    } catch (e) { if (n === asked) problem = e.message; } finally { if (n === asked) making = false; }
  }
  function touched() { clearTimeout(timer); if (d.ready && whole) timer = setTimeout(make, 700); }
  function reset() { values = Object.fromEntries(d.params.map((p) => [p.name, own(p)])); touched(); }
  async function keep() {
    keeping = true; problem = '';
    try {
      const r = await (await post('', { values: sent(), name: name.trim() || null })).json();
      toast(r.new ? `Saved as ${r.file.filename}` : `This model is already here as ${r.file.filename}`);
      onsaved();
    } catch (e) { problem = e.message; } finally { keeping = false; }
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />
<div class="fixed inset-0 z-40 bg-black/40 grid place-items-center p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="panel box text-sm" role="dialog" aria-modal="true" aria-label="Adjust {stem}">
    <div class="flex items-center gap-3"><h3 class="font-semibold text-lg mr-auto">Adjust {stem}</h3><button class="btn sm" onclick={onclose}>Close</button></div>
    {#if !d}<p class={problem ? '' : 'muted'}>{problem || 'Reading the model...'}</p>
    {:else}
      <div class="two">
        <div class="fields" data-testid="adjust-fields">
          {#if !d.ready}<p class="note">This hub can't make adjustable models yet. Update OpenPrintHQ, then open this again.</p>{/if}
          {#if !d.params.length}<p class="muted">This script has nothing to adjust. You can save it as an STL the way it is.</p>{/if}
          {#each groups as [g, list] (g)}
            <fieldset>
              {#if g}<legend>{g}</legend>{/if}
              {#each list as p (p.name)}
                <div class="field">
                  <label for="adj-{p.name}">{p.note || p.label}</label>
                  {#if typeof p.value === 'boolean'}
                    <input id="adj-{p.name}" type="checkbox" bind:checked={values[p.name]} onchange={touched} />
                  {:else if p.options}
                    <select id="adj-{p.name}" class="input" bind:value={values[p.name]} onchange={touched}>{#each p.options as o}<option value={o.value}>{o.label}</option>{/each}</select>
                  {:else if Array.isArray(p.value)}
                    <span class="flex gap-1">{#each p.value as _, i}<input id={i ? undefined : `adj-${p.name}`} aria-label="{p.note || p.label}, number {i + 1}" class="input num" type="number" step={p.step || 'any'} min={p.min} max={p.max} bind:value={values[p.name][i]} oninput={touched} />{/each}</span>
                  {:else if typeof p.value === 'number'}
                    <span class="flex gap-2 items-center">
                      {#if p.min != null && p.max != null}<input type="range" class="flex-1" aria-label="{p.note || p.label}, slider" min={p.min} max={p.max} step={p.step || ((p.max - p.min) > 20 ? 1 : 0.1)} bind:value={values[p.name]} oninput={touched} />{/if}
                      <input id="adj-{p.name}" class="input num" type="number" step={p.step || 'any'} min={p.min} max={p.max} bind:value={values[p.name]} oninput={touched} />
                    </span>
                  {:else}
                    <input id="adj-{p.name}" class="input" maxlength={p.max_length || 500} bind:value={values[p.name]} oninput={touched} />
                  {/if}
                </div>
              {/each}
            </fieldset>
          {/each}
        </div>
        <div class="view">
          <StlView data={stl} label="{stem} in 3D" onsize={(s) => (size = s)} />
          <p class="text-xs" data-testid="adjust-state" aria-live="polite">{#if problem}<span class="problem">{problem}</span>{:else if making}Making the model...{:else if size}{size.join(' x ')} mm{/if}</p>
        </div>
      </div>
      <div class="flex flex-wrap gap-2 items-center">
        <button class="btn" disabled={!changed.length} onclick={reset}>Back to the script's values</button>
        <input class="input ml-auto" style="width: 16rem" maxlength="120" aria-label="Name of the new file" placeholder="{stem} adjusted" bind:value={name} />
        <button class="btn primary" disabled={!d.ready || keeping || !whole} onclick={keep}>{keeping ? 'Saving...' : 'Save as a new STL'}</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .box { width: min(72rem, 100%); max-height: 92vh; overflow: auto; padding: 1.25rem; display: flex; flex-direction: column; gap: 0.9rem; }
  .two { display: grid; grid-template-columns: minmax(18rem, 24rem) 1fr; gap: 1.25rem; min-height: 0; }
  .fields { max-height: 60vh; overflow: auto; padding-right: 0.5rem; }
  .view { display: grid; grid-template-rows: 1fr auto; gap: 0.5rem; min-height: 60vh; }
  .problem { white-space: pre-line; }
  fieldset + fieldset { margin-top: 1rem; }
  legend { font-weight: 600; margin-bottom: 0.4rem; }
  .field { display: grid; gap: 0.25rem; margin-bottom: 0.7rem; }
  .field input[type='checkbox'] { justify-self: start; }
  .num { width: 6rem; }
  @media (max-width: 52rem) { .two { grid-template-columns: 1fr; } .view { min-height: 20rem; } .fields { max-height: none; } }
</style>
