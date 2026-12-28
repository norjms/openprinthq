<script>
  // Farm settings: other electricity prices at times of the day, and hours in which no job starts.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { api } from '#lib/api.js';
  import { readTimes, priceFault, priceSettings, quietSettings, browserZone } from '#lib/dayTimes.js';

  let { settings, symbol = '$' } = $props();
  // svelte-ignore state_referenced_locally
  let t = $state(readTimes(settings));
  let busy = $state('');
  let priceMsg = $state(null);
  let quietMsg = $state(null);

  async function savePrices() {
    const fault = t.byTime ? priceFault(t.slots) : '';
    if (fault) { priceMsg = { kind: 'err', text: fault }; return; }
    busy = 'price'; priceMsg = null;
    try { await api.updateEngineSettings(priceSettings(t.byTime, t.slots, browserZone(), t.otherSource)); t.zone = browserZone(); priceMsg = { kind: 'ok', text: 'Saved.' }; }
    catch (e) { priceMsg = { kind: 'err', text: e.message || 'The prices were not saved.' }; }
    finally { busy = ''; }
  }
  async function saveQuiet() {
    if (t.quiet.on && (!t.quiet.from || !t.quiet.to || t.quiet.from === t.quiet.to)) { quietMsg = { kind: 'err', text: 'Give a start and an end that differ.' }; return; }
    busy = 'quiet'; quietMsg = null;
    try { await api.updateEngineSettings(quietSettings(t.quiet)); t.zone = browserZone(); quietMsg = { kind: 'ok', text: 'Saved.' }; }
    catch (e) { quietMsg = { kind: 'err', text: e.message || 'The hours were not saved.' }; }
    finally { busy = ''; }
  }
</script>

{#if t}
  <div class="card card-pad times" data-testid="price-times">
    <h3>Electricity by time of day</h3>
    <p class="muted">For a contract with a night price. A print's cost is counted over the hours it ran; outside these times the price above is used.</p>
    <label class="opt"><input type="checkbox" bind:checked={t.byTime} /> <span>Other prices at some times</span></label>
    {#if t.byTime}
      {#each t.slots as x, i (x)}
        <div class="row">
          <input class="input" type="time" bind:value={x.from} aria-label="From" /> <span class="muted">to</span>
          <input class="input" type="time" bind:value={x.to} aria-label="To" /> <span class="cur">{symbol}</span>
          <input class="input price" type="number" min="0" step="0.01" bind:value={x.price} aria-label="Price per kWh" /> <span class="muted">per kWh</span>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => t.slots.splice(i, 1)}>Remove</button>
        </div>
      {/each}
      {#if t.slots.length < 12}<button type="button" class="btn btn-ghost btn-sm add" onclick={() => t.slots.push({ from: '23:00', to: '07:00', price: '' })}>Add a time</button>{/if}
    {/if}
    <div class="row"><button type="button" class="btn btn-primary btn-sm" onclick={savePrices} disabled={busy === 'price'}>{busy === 'price' ? 'Saving' : 'Save'}</button>
      {#if priceMsg}<span class={priceMsg.kind === 'ok' ? 'ok' : 'err'} role="status">{priceMsg.text}</span>{/if}</div>
  </div>

  <div class="card card-pad times" data-testid="no-new-jobs">
    <h3>Hours without new jobs</h3>
    <p class="muted">For a quiet night. A job that would still be printing in these hours waits until they are over. A print that already runs goes on.</p>
    <label class="opt"><input type="checkbox" bind:checked={t.quiet.on} /> <span>Start no jobs into these hours</span></label>
    <div class="row">
      <input class="input" type="time" bind:value={t.quiet.from} disabled={!t.quiet.on} aria-label="No new jobs from" /> <span class="muted">to</span>
      <input class="input" type="time" bind:value={t.quiet.to} disabled={!t.quiet.on} aria-label="No new jobs until" />
      <span class="muted zone">Time zone: {t.zone.replaceAll('_', ' ')}</span>
    </div>
    <div class="row"><button type="button" class="btn btn-primary btn-sm" onclick={saveQuiet} disabled={busy === 'quiet'}>{busy === 'quiet' ? 'Saving' : 'Save'}</button>
      {#if quietMsg}<span class={quietMsg.kind === 'ok' ? 'ok' : 'err'} role="status">{quietMsg.text}</span>{/if}</div>
  </div>
{/if}

<style>
  .times { margin-top: 1.2rem; }
  .times p { margin: 0.3rem 0 0.9rem; font-size: 0.9rem; }
  .opt { display: flex; align-items: center; gap: 0.5rem; }
  .row { display: flex; align-items: center; gap: 0.6rem; margin-top: 0.7rem; flex-wrap: wrap; }
  .row .input { width: auto; }
  .row .price { max-width: 110px; }
  .add { margin-top: 0.7rem; }
  .cur { margin-left: 0.6rem; }
  .zone { font-size: 0.85rem; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
