<script>
  // Is the plate empty? The engine compares the camera's picture with pictures of the empty plate kept here, before a
  // print starts and after an eject (OPHQ-103, 104, 117).
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount, untrack } from 'svelte';
  import { api } from '#lib/api.js';
  import PlateZones from '#lib/components/PlateZones.svelte';

  let { printer } = $props();
  const id = untrack(() => printer.id);
  let on = $state(untrack(() => !!printer.plate_detection_enabled)), both = $state(untrack(() => !!printer.plate_check_both_cameras));
  let zones = $state(untrack(() => printer.plate_check_ignore || []));
  const external = $derived(!!(printer.external_camera_enabled && printer.external_camera_url));
  let pics = $state(null), busy = $state(''), msg = $state(null), seen = $state(null), drawing = $state(null), off = $state(false);
  const empty = $derived((pics || []).filter((p) => !p.not_ready)), notReady = $derived((pics || []).filter((p) => p.not_ready));

  async function load() {
    try { const r = await api.platePictures(id); pics = Array.isArray(r) ? r : r.references || []; }
    catch (e) { if (e.status === 503) off = true; else msg = { k: 'err', t: e.message }; }
  }
  onMount(load);
  async function run(what, fn) {
    busy = what; msg = null;
    try { await fn(); } catch (e) { msg = { k: 'err', t: e.message || 'That did not work. Try again.' }; }
    finally { busy = ''; }
  }
  const take = (bad) => run(bad ? 'bad' : 'good', async () => {
    const r = await api.takePlatePicture(id, { notReady: bad });
    if (r.success === false) throw new Error('The camera gave no picture. Look whether it is online, then try again.');
    seen = null; await load(); msg = { k: 'ok', t: 'Picture kept.' };
  });
  const drop = (p) => run('drop', async () => { await api.deletePlatePicture(id, p.index); await load(); });
  const look = () => run('look', async () => { seen = await api.checkPlate(id); });
  const set = (patch) => run('set', async () => {
    const p = await api.updatePrinter(id, patch);
    on = !!p.plate_detection_enabled; both = !!p.plate_check_both_cameras; zones = p.plate_check_ignore || [];
    msg = { k: 'ok', t: 'Saved.' };
  });
  async function saveZones(list, everywhere) {
    drawing = null;
    await set({ plate_check_ignore: list });
    if (!everywhere || msg?.k === 'err') return;
    await run('set', async () => {
      const same = (await api.printers()).filter((p) => p.id !== id && p.model === printer.model);
      const got = await Promise.allSettled(same.map((p) => api.updatePrinter(p.id, { plate_check_ignore: list })));
      const bad = same.filter((_, i) => got[i].status === 'rejected').map((p) => p.name);
      if (bad.length) throw new Error(`Saved here, but not on ${bad.join(', ')}.`);
      msg = { k: 'ok', t: `Saved here and on ${same.length} other ${printer.model}.` };
    });
  }
  const verdict = $derived(!seen ? null : seen.needs_calibration ? { k: 'err', t: 'It has no picture of the empty plate to compare with yet.' }
    : seen.failure_reason ? { k: 'err', t: 'It could not look: the camera gave no picture.' }
    : seen.is_empty ? { k: 'ok', t: `The plate looks empty (${Number(seen.difference_percent).toFixed(1)}% different).` }
    : { k: 'err', t: /not ready/.test(seen.message || '') ? 'It looks like one of your pictures of a plate that is not ready.' : `Something is on the plate (${Number(seen.difference_percent).toFixed(1)}% different).` });
</script>

{#snippet pictures(list, none)}
  <div class="pics">
    {#each list as p (p.index + p.timestamp)}
      <figure>
        <img src="{api.platePicture(id, p.index)}&v={encodeURIComponent(p.timestamp)}" alt={p.not_ready ? 'A plate that is not ready' : 'The empty plate'} />
        <figcaption>{p.camera === 'built_in' ? 'Inside' : external ? 'Added camera' : 'Camera'}<button class="x" onclick={() => drop(p)} disabled={!!busy} aria-label="Delete this picture">✕</button></figcaption>
      </figure>
    {:else}<p class="muted tiny">{none}</p>{/each}
  </div>
{/snippet}

<div class="card card-pad plate" data-testid="plate-check">
  <span class="eyebrow">Plate check</span>
  {#if off}
    <p class="muted">The print engine on this farm can't compare pictures.</p>
  {:else}
    <p class="muted intro">Before a print starts, the camera looks whether the plate is empty. If something is on it, the print is paused and waits for you. The light in the printer goes on for the picture. When the camera gives no picture, the print goes on and you get an alert.</p>
    <label class="opt"><input type="checkbox" checked={on} onchange={(e) => set({ plate_detection_enabled: e.currentTarget.checked })} disabled={!!busy} /><span>Look before every print</span></label>
    {#if external}
      <label class="opt"><input type="checkbox" checked={both} onchange={(e) => set({ plate_check_both_cameras: e.currentTarget.checked })} disabled={!!busy} />
        <span>Look through both cameras <span class="muted tiny">The added one and the one inside. Both have to see an empty plate. Take a new picture of it after turning this on.</span></span></label>
    {/if}
    <div class="two">
      <section><h4>The empty plate</h4>
        {@render pictures(empty, 'None yet. Clear the plate, then take one. Take more with other plates or in other light.')}
        <button class="btn btn-primary btn-sm" onclick={() => take(false)} disabled={!!busy}>{busy === 'good' ? 'Taking it' : 'The plate is empty: take a picture'}</button></section>
      <section><h4>Not ready</h4>
        {@render pictures(notReady, 'Pictures of what it should never take for empty: a purge line, a thin part, no plate at all.')}
        <button class="btn btn-ghost btn-sm" onclick={() => take(true)} disabled={!!busy}>{busy === 'bad' ? 'Taking it' : 'Not ready: take a picture'}</button></section>
    </div>
    <p class="muted tiny">It keeps the last five of each kind and camera.</p>
    <div class="line">
      <button class="btn btn-ghost btn-sm" onclick={look} disabled={!!busy || !empty.length}>{busy === 'look' ? 'Looking' : 'Look now'}</button>
      <button class="btn btn-ghost btn-sm" onclick={() => (drawing = empty.find((p) => !p.camera) || empty[0])} disabled={!!busy || !empty.length}>Parts that don't count{zones.length ? ` (${zones.length})` : ''}</button>
    </div>
    {#if verdict}<p class={verdict.k} role="status">{verdict.t}</p>{/if}
    {#if seen?.debug_image_url || seen?.debug_image}<img class="debug" src={seen.debug_image_url || `data:image/jpeg;base64,${seen.debug_image}`} alt="What it compared, with what is different marked" />{/if}
    {#if msg}<p class={msg.k} role={msg.k === 'err' ? 'alert' : 'status'}>{msg.t}</p>{/if}
  {/if}
</div>

{#if drawing}
  <PlateZones printerId={id} pictures={empty} model={printer.model} {zones} onclose={() => (drawing = null)} onsave={saveZones} />
{/if}

<style>
  .plate { margin-top: 1.2rem; }
  .intro { font-size: 0.86rem; margin: 0.3rem 0 1rem; max-width: 72ch; }
  .opt { display: flex; align-items: flex-start; gap: 0.5rem; font-size: 0.9rem; margin: 0.6rem 0; }
  .opt input { width: auto; margin-top: 0.2rem; accent-color: var(--ophq-primary); }
  .opt .tiny { display: block; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1.2rem; margin-top: 1rem; }
  h4 { margin: 0 0 0.5rem; font-size: 0.9rem; }
  .pics { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.6rem; min-height: 3rem; }
  figure { margin: 0; width: 112px; }
  figure img { display: block; width: 112px; height: 70px; object-fit: cover; border-radius: 6px; background: var(--ophq-border-soft); }
  figcaption { display: flex; justify-content: space-between; align-items: center; font-size: 0.72rem; color: var(--ophq-muted); }
  .x { background: none; border: 0; color: inherit; cursor: pointer; padding: 0.3rem; }
  .line { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.8rem 0; }
  .tiny { font-size: 0.78rem; line-height: 1.45; }
  .debug { display: block; max-width: min(100%, 640px); border-radius: 8px; margin-top: 0.6rem; }
  .ok { color: var(--ophq-success); font-size: 0.88rem; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; }
</style>
