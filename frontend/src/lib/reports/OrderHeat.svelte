<script>
  // Reports > What sells: units ordered per tag, category or color over time. The stronger the color, the more units.
  import { api } from '#lib/api.js';
  let { days } = $props();
  let by = $state('tag');
  let d = $state(null);
  let failed = $state(false);
  $effect(() => {
    const want = `/api/reports/orders?days=${days}&by=${by}`;
    let old = false;
    failed = false;
    api.get(want).then((r) => { if (!old) d = r; }).catch(() => { if (!old) failed = true; });
    return () => { old = true; };
  });
  const most = $derived(d ? Math.max(1, ...d.rows.flatMap((r) => r.cells)) : 1);
  // the hub sends whole days: read as such, so no time zone moves them
  const day = (iso, o) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, o);
  // days in a row only say the month where it starts, so 30 of them fit
  const head = (iso, i) => (d.step === 'month' ? day(iso, { month: 'short' }) : d.step === 'day' && i && !iso.endsWith('-01') ? String(Number(iso.slice(8))) : day(iso, { month: 'numeric', day: 'numeric' }));
  const when = (iso) => (d.step === 'month' ? day(iso, { month: 'long', year: 'numeric' }) : `${d.step === 'week' ? 'Week of ' : ''}${day(iso, { month: 'short', day: 'numeric' })}`);
  const units = (n) => `${n} ${n === 1 ? 'unit' : 'units'}`;
  const WORDS = { tag: 'tag', category: 'category', color: 'color' };
  const shade = (n) => (n ? `color-mix(in srgb, var(--ah-accent) ${Math.round(18 + 62 * (n / most))}%, transparent)` : 'var(--ah-track)');
</script>

<div class="panel p-4" data-testid="order-heat">
  <div class="flex flex-wrap items-center gap-3 mb-3">
    <h2 class="font-semibold mr-auto">What sells, and when</h2>
    <label class="text-sm">By <select class="input inline-block" style="width: auto" bind:value={by}>
      <option value="tag">model tag</option><option value="category">category</option><option value="color">color</option></select></label>
  </div>
  {#if failed}<p>The orders could not be read. Load the page again.</p>
  {:else if !d}<p class="muted">Loading...</p>
  {:else if !d.rows.length}<p class="muted">{d.total ? `None of the ${units(d.total)} sold in this period has a ${WORDS[d.by]}. ${d.by === 'tag' ? "Tags are set on a model's page." : ''}` : 'No paid orders in this period.'}</p>
  {:else}
    <div class="scroll-x">
      <table class="heat">
        <thead><tr><th scope="col"></th><th scope="col">Units</th>{#each d.columns as c, i}<th scope="col" title={when(c)}>{head(c, i)}</th>{/each}</tr></thead>
        <tbody>
          {#each d.rows as r (r.name)}
            <tr><th scope="row">{r.name}</th><td class="sum">{r.units}</td>
              {#each r.cells as n, i}<td class:strong={n / most > 0.6} style="background: {shade(n)}" title={`${r.name}, ${when(d.columns[i])}: ${units(n)}`}>{n || ''}</td>{/each}</tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="text-xs muted mt-3">{units(d.total)} in {d.orders} paid {d.orders === 1 ? 'order' : 'orders'}, by the day they were placed.{d.by === 'tag' ? ' A model with several tags counts under each.' : ''}{d.without ? ` ${units(d.without)} without a ${WORDS[d.by]} ${d.without === 1 ? 'is' : 'are'} not shown.` : ''}{d.more ? ` ${d.more} more with fewer units.` : ''}</p>
  {/if}
</div>

<style>
  .heat { border-collapse: separate; border-spacing: 3px; width: 100%; font-size: 0.78rem; font-variant-numeric: tabular-nums; }
  .heat th { font-weight: 500; color: var(--ah-text-muted, inherit); padding: 0 1px; white-space: nowrap; }
  .heat tbody th { text-align: left; padding-right: 12px; color: inherit; max-width: 14rem; overflow: hidden; text-overflow: ellipsis; }
  .heat td { min-width: 1.55rem; height: 1.9rem; text-align: center; border-radius: 6px; }
  .heat .strong { color: var(--ah-on-accent, #10202c); font-weight: 600; }
  .heat .sum { font-weight: 600; background: none; }
</style>
