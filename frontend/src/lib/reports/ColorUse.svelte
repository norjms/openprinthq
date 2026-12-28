<script>
  // Reports > Filament use: how much of each material and color went into the prints of the period.
  import { fmtMoney } from '#lib/api.js';
  let { colors, days } = $props();
  const kg = (g) => (g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`);
  let max = $derived(Math.max(1, ...colors.map((c) => c.g)));
</script>

<div class="panel p-4 scroll-x mb-4" data-testid="color-use">
  <div class="flex items-center mb-3"><h2 class="font-semibold mr-auto">Filament by color, last {days} days</h2><a class="btn sm" href={`/api/reports/colors.csv?days=${days}`}>CSV</a></div>
  <table class="grid">
    <thead><tr><th>Filament</th><th style="min-width: 180px">Used</th><th class="text-right">Prints</th><th class="text-right">In failed prints</th><th class="text-right">Cost</th></tr></thead>
    <tbody>
      {#each colors as c}
        <tr>
          <td><span class="swatch" style="background: {c.color ? '#' + c.color : 'transparent'}"></span> <b>{c.type || 'Unknown'}</b> <span class="text-sm">{c.name || ''}</span>
            <span class="text-xs muted">{c.color ? '#' + c.color.toUpperCase() : 'color not known'}</span></td>
          <td><div class="flex items-center gap-2"><div class="h-2 flex-1 rounded" style="background: var(--ah-track)"><div class="h-2 rounded" style="width: {(100 * c.g) / max}%; background: var(--ah-accent)"></div></div><span class="text-sm" style="min-width: 4.5rem; text-align: right">{kg(c.g)}</span></div></td>
          <td class="text-right">{c.jobs}</td><td class="text-right">{c.failed_g ? kg(c.failed_g) : ''}</td><td class="text-right">{fmtMoney(c.cost)}</td>
        </tr>
      {:else}<tr><td colspan="5" class="muted text-center py-4">No finished prints in this period.</td></tr>{/each}
    </tbody>
  </table>
  <p class="text-xs muted mt-2">The colors are those the files were sliced with. A print with several filaments is split the way its file splits them.</p>
</div>
