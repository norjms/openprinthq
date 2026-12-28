<script>
  // Draw the parts of the camera's picture that the plate check leaves out: a parked toolhead, a cable, a display.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { untrack } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';

  let { printerId, pictures = [], model = '', zones = [], onclose = () => {}, onsave = () => {} } = $props();
  const cameras = $derived([...new Set(pictures.map((p) => p.camera || null))]);
  let cam = $state(untrack(() => cameras[0] ?? null)), list = $state(untrack(() => zones.map((z) => ({ ...z })))), all = $state(false);
  let box = $state(null), from = $state(null), to = $state(null);
  const pic = $derived(pictures.find((p) => (p.camera || null) === cam));
  const here = $derived(list.filter((z) => (z.camera || null) === cam));
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const at = (e) => { const r = box.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }; };
  const round = (v) => Math.round(v * 1000) / 1000;
  const draft = $derived(from && to ? { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) } : null);
  const css = (z) => `left:${z.x * 100}%;top:${z.y * 100}%;width:${z.w * 100}%;height:${z.h * 100}%`;
  function down(e) { if (list.length >= 12 || e.target.closest('button')) return; box.setPointerCapture(e.pointerId); from = to = at(e); }
  function up() {
    if (draft && draft.w > 0.01 && draft.h > 0.01) list = [...list, { x: round(draft.x), y: round(draft.y), w: round(draft.w), h: round(draft.h), ...(cam ? { camera: cam } : {}) }];
    from = to = null;
  }
</script>

<ModalShell title="Parts that don't count" subtitle="Drag over what moves or changes but is not on the plate" width="860px" {onclose}>
  {#if cameras.length > 1}
    <div class="tabs">{#each cameras as c}<button class={['btn', 'btn-sm', c === cam ? 'btn-primary' : 'btn-ghost']} onclick={() => (cam = c)}>{c ? 'Camera inside' : 'Added camera'}</button>{/each}</div>
  {/if}
  <div class="pic" bind:this={box} role="application" aria-label="Picture of the plate" onpointerdown={down} onpointermove={(e) => { if (from) to = at(e); }} onpointerup={up} onpointercancel={() => (from = to = null)}>
    <img src={api.platePicture(printerId, pic.index, 1280)} alt="The empty plate" draggable="false" />
    {#each here as z, i}<div class="zone" style={css(z)}><button onclick={() => (list = list.filter((x) => x !== z))} aria-label="Remove part {i + 1}">✕</button></div>{/each}
    {#if draft}<div class="zone new" style={css(draft)}></div>{/if}
  </div>
  <label class="opt"><input type="checkbox" bind:checked={all} /><span>Use the same parts on every other {model || 'printer of this model'}</span></label>
  {#snippet footer()}
    <span class="muted tiny">{here.length ? `${here.length} ${here.length === 1 ? 'part' : 'parts'}` : 'Everything counts'}</span><span class="gap"></span>
    <button class="btn btn-ghost btn-sm" onclick={() => onclose()}>Cancel</button>
    <button class="btn btn-primary btn-sm" onclick={() => onsave($state.snapshot(list), all)}>Save</button>
  {/snippet}
</ModalShell>

<style>
  .tabs { display: flex; gap: 0.4rem; margin-bottom: 0.7rem; }
  .pic { position: relative; touch-action: none; cursor: crosshair; user-select: none; border-radius: 8px; overflow: hidden; background: #000; min-height: 160px; }
  .pic img { display: block; width: 100%; pointer-events: none; }
  .zone { position: absolute; background: rgba(120,130,140,0.72); border: 1px solid #fff; }
  .zone.new { border-style: dashed; }
  .zone button { position: absolute; top: 2px; right: 2px; border: 0; border-radius: 4px; background: rgba(0,0,0,0.6); color: #fff; cursor: pointer; width: 24px; height: 24px; }
  .opt { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; margin-top: 0.8rem; }
  .opt input { width: auto; accent-color: var(--ophq-primary); }
  .tiny { font-size: 0.8rem; }
  .gap { flex: 1; }
</style>
