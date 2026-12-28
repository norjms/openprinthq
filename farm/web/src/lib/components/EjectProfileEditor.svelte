<script>
  // One ejection profile: its steps in order, and what has to be true before the next job may start.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { untrack } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { EMPTY, move, toGcode, toProfile, toSteps } from '#lib/ejectSteps.js';

  let { profile = null, klipper = false, others = 0, onclose = () => {}, onsaved = () => {}, ondeleted = () => {} } = $props();
  const p = untrack(() => ({ ...EMPTY, ...profile }));
  let f = $state({ ...p, steps: toSteps(p.gcode), plates: (p.allowed_plates || []).join(', '), wait_min: p.timeout_s / 60 });
  let asText = $state(false), text = $state(''), busy = $state(false), err = $state(''), sure = $state(false);

  function flip() { if (asText) f.steps = toSteps(text); else text = toGcode(f.steps); asText = !asText; }
  async function save() {
    if (asText) f.steps = toSteps(text);
    const { profile: body, error } = toProfile(f);
    if (error) { err = error; return; }
    busy = true; err = '';
    try { onsaved(await api.saveEjectionProfile(body, p.id)); }
    catch (e) { err = e.message || 'That could not be saved. Try again.'; }
    finally { busy = false; }
  }
  async function remove() {
    busy = true; err = '';
    try { await api.deleteEjectionProfile(p.id); ondeleted(p.id); }
    catch (e) { err = e.message || 'That could not be deleted. Try again.'; }
    finally { busy = false; }
  }
</script>

<ModalShell title={p.id ? `Edit "${p.name}"` : 'New ejection profile'} width="720px" {busy} {onclose}>
  <div class="form" data-testid="eject-editor">
    <label><span>Name</span><input class="input" bind:value={f.name} maxlength="100" placeholder="Sweep from the back" /></label>
    <div class="row head"><b>Steps</b><button class="btn btn-ghost btn-sm" onclick={flip}>{asText ? 'As a list' : 'As text'}</button></div>
    <p class="muted tiny">{klipper ? 'A macro of the printer or a line of G-code each, sent from top to bottom.' : 'A line of G-code each, sent from top to bottom.'} A wrong step can drive the toolhead into the part, so try it by hand first.</p>
    {#if asText}
      <textarea class="input mono" rows="8" bind:value={text} aria-label="Steps, one per line" spellcheck="false"></textarea>
    {:else}
      <ol>
        {#each f.steps as _, i}
          <li>
            <input class="input mono" bind:value={f.steps[i]} aria-label="Step {i + 1}" spellcheck="false" />
            <button class="btn btn-ghost btn-sm" onclick={() => (f.steps = move(f.steps, i, -1))} disabled={i === 0} aria-label="Move step {i + 1} up">↑</button>
            <button class="btn btn-ghost btn-sm" onclick={() => (f.steps = move(f.steps, i, 1))} disabled={i === f.steps.length - 1} aria-label="Move step {i + 1} down">↓</button>
            <button class="btn btn-ghost btn-sm" onclick={() => (f.steps = f.steps.filter((_, j) => j !== i))} aria-label="Remove step {i + 1}">✕</button>
          </li>
        {/each}
      </ol>
      <button class="btn btn-ghost btn-sm" onclick={() => (f.steps = [...f.steps, ''])}>Add a step</button>
    {/if}
    <div class="grid">
      <label><span>Bed at or below (°C)</span><input class="input" type="number" min="0" max="120" bind:value={f.max_bed_temp_c} /></label>
      <label><span>Wait at most (minutes)</span><input class="input" type="number" min="1" max="240" bind:value={f.wait_min} /></label>
      <label><span>Time for the eject (seconds)</span><input class="input" type="number" min="0" max="3600" bind:value={f.settle_s} /></label>
      <label><span>Parts in a row (0 = no limit)</span><input class="input" type="number" min="0" max="1000" bind:value={f.max_consecutive} /></label>
    </div>
    <p class="muted tiny">After that many parts somebody has to look at the plate and mark it as cleared.</p>
    <label class="tick"><input type="checkbox" bind:checked={f.verify_with_camera} /><span>Look through the camera afterwards <span class="muted tiny">The next job starts only when the plate check sees an empty plate. It needs its pictures of the empty plate.</span></span></label>
    <details open={!!(f.before_url || f.after_url || f.plates)}>
      <summary>Plates, and something else that has to happen</summary>
      <label><span>Only with these plates <span class="muted">(separated by commas, empty = any)</span></span><input class="input" bind:value={f.plates} placeholder="Textured PEI, Smooth PEI" /></label>
      <label><span>Call this address before the eject</span><input class="input mono" bind:value={f.before_url} placeholder="http://192.0.2.5:8123/api/webhook/open-door" /></label>
      <label><span>Call this address after it</span><input class="input mono" bind:value={f.after_url} placeholder="http://192.0.2.5:8123/api/webhook/close-door" /></label>
      <p class="muted tiny">For a door or a conveyor. If the first one doesn't answer that it worked, nothing is ejected. If the second one doesn't, the plate keeps waiting for somebody.</p>
    </details>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </div>
  {#snippet footer()}
    {#if p.id && sure}
      <span class="tiny">Delete it?{others ? ` ${others === 1 ? 'One printer uses' : `${others} printers use`} it and will no longer eject.` : ''}</span>
      <button class="btn btn-danger btn-sm" onclick={remove} disabled={busy}>Delete</button><button class="btn btn-ghost btn-sm" onclick={() => (sure = false)}>Keep it</button>
    {:else if p.id}<button class="btn btn-ghost btn-sm" onclick={() => (sure = true)} disabled={busy}>Delete</button>{/if}
    <span class="gap"></span>
    <button class="btn btn-ghost btn-sm" onclick={() => onclose()} disabled={busy}>Cancel</button>
    <button class="btn btn-primary btn-sm" onclick={save} disabled={busy}>{busy ? 'Saving' : 'Save'}</button>
  {/snippet}
</ModalShell>

<style>
  .form { display: flex; flex-direction: column; gap: 0.75rem; }
  label > span:first-child { display: block; font-size: 0.8rem; color: var(--ophq-text-2); margin-bottom: 0.25rem; }
  .row { display: flex; align-items: center; justify-content: space-between; }
  .tiny { font-size: 0.78rem; line-height: 1.45; margin: 0; }
  .mono { font-family: var(--font-mono); font-size: 0.84rem; }
  ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; }
  li { display: flex; gap: 0.3rem; align-items: center; }
  li .input { flex: 1; min-width: 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0.7rem; align-items: end; }
  .tick { display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.9rem; }
  .tick input { width: auto; margin-top: 0.2rem; accent-color: var(--ophq-primary); }
  .tick > span:last-child { margin: 0; font-size: 0.9rem; color: var(--ophq-text); }
  .tick .tiny { display: block; }
  details > label { display: block; margin-top: 0.7rem; }
  details p { margin-top: 0.6rem; }
  summary { cursor: pointer; font-size: 0.88rem; color: var(--ophq-text-2); }
  .gap { flex: 1; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0; }
</style>
