<script>
  // Tags to put on files: type one and press Enter, or pick one that is there already.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import Icon from '#lib/components/AppIcon.svelte';
  /** names: the tags as text, bound. all: every tag there is, [{ id, name, file_count }]. */
  let { names = $bindable([]), all = [], id = 'tags', label = 'Tags' } = $props();
  let typed = $state('');
  const has = (n) => names.some((x) => x.toLowerCase() === n.toLowerCase());
  const offer = $derived(all.filter((t) => !has(t.name) && t.name.toLowerCase().includes(typed.trim().toLowerCase())).slice(0, 8));
  function add(n) {
    const t = n.trim().slice(0, 64);
    if (t && !has(t)) names = [...names, all.find((x) => x.name.toLowerCase() === t.toLowerCase())?.name || t];
    typed = '';
  }
  /** What was typed but not entered counts too: the dialog calls this before it saves. */
  export function finish() { add(typed); }
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="box">
    {#each names as n (n)}<span class="tag">{n}<button type="button" onclick={() => (names = names.filter((x) => x !== n))} aria-label="Remove {n}"><Icon name="x" size={11} /></button></span>{/each}
    <input {id} bind:value={typed} placeholder={names.length ? '' : 'Type a tag and press Enter'} autocomplete="off"
           onkeydown={(e) => { if ((e.key === 'Enter' || e.key === ',') && typed.trim()) { e.preventDefault(); add(typed); } else if (e.key === 'Backspace' && !typed) names = names.slice(0, -1); }} />
  </div>
  {#if offer.length}<div class="offer">{#each offer as t (t.id)}<button type="button" onclick={() => add(t.name)}>{t.name}</button>{/each}</div>{/if}
</div>

<style>
  .box { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 8px; border: 1px solid var(--ah-field-line); border-radius: var(--ah-radius-btn-sm); }
  .box:focus-within { box-shadow: var(--ah-focus); }
  .box input { all: unset; flex: 1 1 120px; min-width: 100px; font-size: calc(14px * var(--ophq-text-scale, 1)); padding: 4px; }
  .tag { display: inline-flex; align-items: center; gap: 4px; padding: 3px 4px 3px 10px; border-radius: 999px; background: var(--ah-glass); font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .tag button { all: unset; cursor: pointer; padding: 3px 5px; border-radius: 999px; } .tag button:focus-visible { box-shadow: var(--ah-focus); }
  .offer { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
  .offer button { all: unset; cursor: pointer; padding: 2px 9px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); border: 1px dashed var(--ah-field-line); border-radius: 999px; color: var(--ah-text-2); }
  .offer button:hover, .offer button:focus-visible { color: var(--ah-text); border-style: solid; }
</style>
