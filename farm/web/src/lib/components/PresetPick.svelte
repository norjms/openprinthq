<script>
  // Pick a slicer preset GenFilament made. The list is read once, when it is first asked for.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import Icon from '#lib/components/AppIcon.svelte';
  let { gfBase, chosen = null, disabled = false, onpick = () => {}, onclear = () => {} } = $props();
  let presets = $state(null), err = $state(''), loading = $state(false), q = $state('');
  async function read() {
    if (presets || loading) return;
    loading = true; err = '';
    try { presets = (await api.genfilamentPresets(gfBase)) || []; } catch (e) { err = e.message || 'GenFilament did not answer.'; } finally { loading = false; }
  }
  const hits = $derived.by(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? (presets || []).filter((p) => { const t = `${p.name} ${p.vendor || ''} ${p.specs?.filament_type || ''}`.toLowerCase(); return words.every((w) => t.includes(w)); }).slice(0, 30) : [];
  });
</script>

{#if chosen}
  <div class="chosen"><span>{chosen.name}</span><button type="button" class="btn btn-ghost btn-sm" onclick={onclear} {disabled} aria-label="Clear preset"><Icon name="x" size={14} /></button></div>
{:else}
  <input class="input" aria-label="Search presets" bind:value={q} onfocus={read} placeholder={loading ? 'Loading presets' : 'Search, for example polylite pla'} autocomplete="off" {disabled} />
  {#if err}<p class="err">{err}</p>{/if}
  {#if q.trim() && presets}<ul>{#each hits as p (p.filament_id)}<li><button type="button" onclick={() => { q = ''; onpick(p); }} {disabled}>{p.name}</button></li>{:else}<li class="none">No preset by that name.</li>{/each}</ul>{/if}
{/if}

<style>
  .input { width: 100%; }
  .chosen { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.3rem 0.6rem; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  ul { list-style: none; margin: 0.3rem 0 0; padding: 0; max-height: 220px; overflow-y: auto; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  button:not(.btn) { all: unset; box-sizing: border-box; width: 100%; cursor: pointer; padding: 0.45rem 0.7rem; font-size: 0.88rem; }
  button:not(.btn):hover, button:not(.btn):focus-visible { background: var(--ah-glass); }
  .none { padding: 0.5rem 0.7rem; font-size: 0.85rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); font-size: 0.85rem; }
</style>
