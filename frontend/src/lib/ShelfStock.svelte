<script>
  // Finished pieces of a product, and the lowest stock below which more are queued as held jobs.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { farmPage } from '#lib/nav.svelte.js';
  import { can } from '#lib/session.svelte.js';
  import { attempt } from '#lib/toast.svelte.js';
  let { productId } = $props();
  let rows = $state(null), saving = $state(false), err = $state('');
  const show = (d) => { rows = d.rows.map((r) => ({ ...r, count0: r.count, minimum0: r.minimum })); };
  onMount(async () => { try { show(await api.get(`/api/products/${productId}/shelf`)); } catch (e) { err = e.message || 'The stock could not be read. Try again.'; } });
  const changed = $derived((rows || []).filter((r) => r.count !== r.count0 || r.minimum !== r.minimum0));
  async function save() {
    saving = true;
    // Only what was changed goes along, so a piece that was counted in the meantime stays counted.
    try {
      const d = await attempt(() => api.put(`/api/products/${productId}/shelf`, { rows: changed.map((r) => ({ variant_id: r.variant_id,
        ...(r.count !== r.count0 ? { count: Number(r.count) || 0 } : {}), ...(r.minimum !== r.minimum0 ? { minimum: Number(r.minimum) || 0 } : {}) })) }), 'Saved');
      if (d) show(d);
    } finally { saving = false; }
  }
</script>

<div class="panel p-5 space-y-3" data-testid="shelf">
  <h3 class="font-semibold">Finished stock</h3>
  {#if rows}
    <div class="shelf text-sm">
      <span class="lbl">{rows[0]?.color_name ? 'Color' : ''}</span><span class="lbl">On the shelf</span><span class="lbl">Lowest stock</span>
      {#each rows as r (r.variant_id)}
        <span class="who">{#if r.color_hex}<i style="background:{r.color_hex}"></i>{/if}{r.color_name || r.sku}</span>
        <input class="input" type="number" min="0" aria-label="On the shelf: {r.color_name || r.sku}" bind:value={r.count} disabled={!can('inventory')} />
        <input class="input" type="number" min="0" aria-label="Lowest stock: {r.color_name || r.sku}" bind:value={r.minimum} disabled={!can('inventory') || !can('farm_queue')} />
        {#if r.problem || r.declined || r.coming}
          <span class="note" class:warn={!!r.problem}>
            {#if r.problem}{r.problem}.
            {:else if r.declined}Someone took a print of this out of the queue, so no more are added until you change a number here.
            {:else}{r.coming} more in the {#if farmPage('/app/queue')}<a class="underline" href={farmPage('/app/queue')} data-sveltekit-reload>print queue</a>{:else}print queue{/if} or waiting for a plate check.{/if}
          </span>
        {/if}
      {/each}
    </div>
    {#if can('inventory')}<button class="btn" onclick={save} disabled={saving || !changed.length}>{saving ? 'Saving…' : 'Save stock'}</button>{/if}
  {:else if err}<p class="text-sm" role="alert">{err}</p>
  {:else}<p class="muted text-sm">One moment</p>{/if}
  <p class="text-xs muted">When fewer are left than the lowest stock, the missing ones go into the print queue as held jobs. Nothing prints until someone releases them. A piece is counted when its plate passes the check. 0 turns it off. Take off what you sell from the shelf yourself: orders are still printed.</p>
</div>

<style>
  .shelf { display: grid; grid-template-columns: minmax(0, 1fr) 7rem 7rem; gap: 0.5rem 0.75rem; align-items: center; }
  .who { display: flex; align-items: center; gap: 0.5rem; overflow-wrap: anywhere; }
  .who i { width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.3); flex: none; }
  .note { grid-column: 1 / -1; font-size: 0.8rem; opacity: 0.85; }
  .note.warn { color: var(--ophq-danger); opacity: 1; }
  @media (max-width: 480px) { .shelf { grid-template-columns: minmax(0, 1fr) 5rem 5rem; } }
</style>
