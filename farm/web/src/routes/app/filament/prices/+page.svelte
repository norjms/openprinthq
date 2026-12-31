<script>
  // What filament costs, by maker and material: one price for all its spools, and for the next one.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import FilamentTabs from '#lib/components/FilamentTabs.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import { moneySign } from '#lib/money.js';
  import { priceGroups, spoolRows } from '#lib/spools.js';

  let groups = $state(null), error = $state(null), sym = $state('$'), typed = $state({}), busy = $state(''), said = $state({});
  async function load() {
    error = null;
    try {
      const [eng, spools] = await Promise.all([api.engineSettings().catch(() => null), api.spools()]);
      sym = moneySign(eng?.currency); groups = priceGroups(spoolRows(spools));
    } catch (e) { error = e.message || 'The farm did not answer.'; }
  }
  onMount(load);
  const value = (g) => typed[g.key] ?? g.price ?? '';
  const changed = (g) => typed[g.key] != null && typed[g.key] !== '' && Number(typed[g.key]) >= 0 && (g.mixed || Number(typed[g.key]) !== g.price);
  async function save(g) {
    busy = g.key;
    try {
      const { errors } = await api.spoolsBulk('update', g.ids, { cost_per_kg: Number(typed[g.key]) });
      said[g.key] = errors.length ? `${errors.length} of ${g.ids.length} spools could not be changed.` : 'Saved';
      delete typed[g.key]; await load();
    } catch (e) { said[g.key] = e.message || 'It could not be saved.'; } finally { busy = ''; }
  }
</script>

<PageTitle page="Filament prices" />
<PageHead title="Filament prices">One price for each maker and material. It goes on every spool of it in stock, and a new spool takes it over. Prints already counted keep their cost.</PageHead>
<FilamentTabs at="prices" />

{#if error}<EngineError {error} onretry={load} />
{:else if !groups}<div class="card card-pad muted">Loading</div>
{:else if !groups.length}<div class="card card-pad muted">Add a spool first. Its maker and material then show up here.</div>
{:else}
  <div class="card list">
    <div class="row head"><span>Maker</span><span>Material</span><span class="num">Spools</span><span class="num">Left</span><span>Price per kg</span><span></span></div>
    {#each groups as g (g.key)}
      <form class="row" onsubmit={(e) => { e.preventDefault(); save(g); }}>
        <span>{g.brand || 'No maker'}</span><span>{g.material}</span><span class="num">{g.ids.length}</span><span class="num">{(g.grams / 1000).toFixed(2)} kg</span>
        <span class="price">{sym.trim()}<input class="input" type="number" min="0" step="0.01" value={value(g)} oninput={(e) => (typed[g.key] = e.target.value)} placeholder={g.mixed ? 'Different prices' : 'No price'} aria-label="Price per kg for {g.brand} {g.material}" /></span>
        <span class="end">{#if changed(g)}<button data-needs="spools" class="btn btn-sm btn-primary" disabled={!!busy}>{busy === g.key ? 'Saving' : `Set for ${g.ids.length} spool${g.ids.length === 1 ? '' : 's'}`}</button>{:else if said[g.key]}<small role="status">{said[g.key]}</small>{/if}</span>
      </form>
    {/each}
  </div>
{/if}

<style>
  .list { overflow: auto; padding: 4px 6px 6px; }
  .row { display: grid; grid-template-columns: 1.2fr 1fr 70px 90px 190px 160px; gap: 16px; align-items: center; padding: 9px 12px; border-bottom: 1px solid var(--ah-row-line); font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .row:last-child { border-bottom: 0; } .head { font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .num { text-align: right; font-variant-numeric: tabular-nums; } .price { display: flex; align-items: center; gap: 0.4rem; } .price .input { width: 100%; }
  .end { text-align: right; } small { color: var(--ah-text-2); }
  @media (max-width: 780px) { .row { grid-template-columns: 1fr 1fr; } .head { display: none; } .num { text-align: left; } }
</style>
