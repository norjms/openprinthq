<script>
  // What this person's printer tiles show and which buttons they have.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import ModalShell from '#lib/components/ModalShell.svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import { SIDE_PANELS, TILE_BUTTONS, TILE_PARTS, moved, normalizeTiles, switched } from '#lib/printerTiles.js';

  let { tiles, onclose, onsave } = $props();
  // svelte-ignore state_referenced_locally
  let draft = $state(normalizeTiles(tiles));
  let busy = $state(false);
  let err = $state('');
  const label = (all, key) => all.find((x) => x.key === key);

  async function save() {
    busy = true; err = '';
    try { await onsave($state.snapshot(draft)); onclose(); }
    catch (e) { err = e?.message || 'Could not save your tiles.'; }
    finally { busy = false; }
  }
</script>

{#snippet rows(all, name, order)}
  <ul>
    {#each draft[name].order as key, i (key)}
      {let d = $derived(label(all, key))}
      <li><label><input type="checkbox" checked={!draft[name].hidden.includes(key)} onchange={() => (draft[name] = switched(draft[name], key))} />
          {#if d.icon}<Icon name={d.icon} size={16} />{/if}<span>{d.label}</span></label>
        {#if order}
          <button type="button" class="btn btn-ghost btn-sm" disabled={i === 0} aria-label="Move {d.label} earlier" onclick={() => (draft[name] = moved(draft[name], key, -1))}><Icon name="up" size={14} /></button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={i === draft[name].order.length - 1} aria-label="Move {d.label} later" onclick={() => (draft[name] = moved(draft[name], key, 1))}><Icon name="down" size={14} /></button>
        {/if}</li>
    {/each}
  </ul>
{/snippet}

<ModalShell title="Printer tiles" subtitle="Just for you. The printers themselves do not change." width="520px" {busy} {onclose}>
  <section><h4>Buttons, in this order</h4>{@render rows(TILE_BUTTONS, 'buttons', true)}</section>
  <section><h4>On a tile</h4>{@render rows(TILE_PARTS, 'parts', false)}</section>
  <section><h4>Beside the tiles</h4>{@render rows(SIDE_PANELS, 'panels', false)}</section>
  <section><h4>On a phone</h4>
    <div class="ah-seg" role="group" aria-label="Tiles side by side on a phone">
      {#each [[1, 'One across'], [2, 'Two across']] as [n, l] (n)}<button type="button" aria-pressed={draft.across === n} onclick={() => (draft.across = n)}>{l}</button>{/each}
    </div></section>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}
    <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={() => (draft = normalizeTiles(null))}>Back to standard</button>
    <button type="button" class="btn btn-primary btn-sm" disabled={busy} onclick={save}>{busy ? 'Saving' : 'Save'}</button>
  {/snippet}
</ModalShell>

<style>
  h4 { margin: 0 0 4px; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  section + section { margin-top: 16px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 6px; min-height: 40px; border-top: 1px solid var(--ah-row-line); }
  li label { flex: 1; display: flex; align-items: center; gap: 10px; }
  li input { width: auto; accent-color: var(--ah-accent); }
  .err { color: var(--ah-chip-bad-text); }
</style>
