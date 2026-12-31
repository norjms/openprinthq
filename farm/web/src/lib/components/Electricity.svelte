<script>
  // Settings, Costs: the farm's currency, what a kWh costs, and other prices at times of the day.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { base as basePath } from '#lib/base.js';
  import { api } from '#lib/api.js';
  import { readTimes, priceFault, priceSettings, browserZone } from '#lib/dayTimes.js';

  const CURRENCIES = [
    ['USD', 'US Dollar ($)'], ['EUR', 'Euro (€)'], ['GBP', 'British Pound (£)'], ['CAD', 'Canadian Dollar ($)'],
    ['AUD', 'Australian Dollar ($)'], ['NZD', 'NZ Dollar ($)'], ['JPY', 'Japanese Yen (¥)'], ['CNY', 'Chinese Yuan (¥)'],
    ['CHF', 'Swiss Franc'], ['SEK', 'Swedish Krona'], ['NOK', 'Norwegian Krone'], ['DKK', 'Danish Krone'],
    ['PLN', 'Polish Złoty'], ['INR', 'Indian Rupee (₹)'], ['ZAR', 'South African Rand'], ['BRL', 'Brazilian Real'],
    ['MXN', 'Mexican Peso ($)']
  ];
  const SIGN = { USD: '$', EUR: '€', GBP: '£', CAD: '$', AUD: '$', NZD: '$', JPY: '¥', CNY: '¥', CHF: 'CHF', SEK: 'kr', NOK: 'kr', DKK: 'kr', PLN: 'zł', INR: '₹', ZAR: 'R', BRL: 'R$', MXN: '$' };

  let s = $state(null);          // the engine's settings, once read
  let failed = $state('');
  let currency = $state('USD');
  let rate = $state('');
  let t = $state(null);          // the prices by time of day; null: this engine has none
  let busy = $state('');
  let rateMsg = $state(null);
  let timeMsg = $state(null);
  const sign = $derived(SIGN[currency] || currency);
  // A currency chosen elsewhere that is not in the list still stands in the box.
  const choices = $derived(CURRENCIES.some(([c]) => c === currency) ? CURRENCIES : [...CURRENCIES, [currency, currency]]);

  onMount(async () => {
    try {
      s = await api.engineSettings();
      currency = s?.currency || 'USD';
      rate = (s?.energy_cost_per_kwh ?? '').toString();
      t = readTimes(s);
    } catch (e) { failed = e.message || 'These settings could not be read.'; }
  });

  async function saveCurrency(v) {
    const was = currency;
    currency = v; busy = 'currency'; rateMsg = null;
    try { await api.updateEngineSettings({ currency: v }); rateMsg = { kind: 'ok', text: 'Currency saved.' }; }
    catch (e) { currency = was; rateMsg = { kind: 'err', text: e.message || 'The currency was not saved.' }; }
    finally { busy = ''; }
  }
  async function saveRate() {
    const v = parseFloat(rate);
    if (isNaN(v) || v < 0) { rateMsg = { kind: 'err', text: 'Enter a price of 0 or more.' }; return; }
    busy = 'rate'; rateMsg = null;
    try { await api.updateEngineSettings({ energy_cost_per_kwh: String(v) }); rate = String(v); rateMsg = { kind: 'ok', text: 'Saved.' }; }
    catch (e) { rateMsg = { kind: 'err', text: e.message || 'The price was not saved.' }; }
    finally { busy = ''; }
  }
  async function saveTimes() {
    const fault = t.byTime ? priceFault(t.slots) : '';
    if (fault) { timeMsg = { kind: 'err', text: fault }; return; }
    busy = 'times'; timeMsg = null;
    try { await api.updateEngineSettings(priceSettings(t.byTime, t.slots, browserZone(), t.otherSource)); t.zone = browserZone(); timeMsg = { kind: 'ok', text: 'Saved.' }; }
    catch (e) { timeMsg = { kind: 'err', text: e.message || 'The prices were not saved.' }; }
    finally { busy = ''; }
  }
</script>

<section class="ah-glass ah-card" data-testid="electricity">
  <h2 class="ah-card-title">Currency and electricity</h2>
  <p class="ah-muted">For the cost figures in <a href="{basePath}/app/statistics">Statistics</a>, print reports and the value of the filament in stock.</p>
  {#if failed}<p class="err" role="alert">{failed}</p>{/if}
  {#if s}
    <div class="ah-field cur"><label for="cursel">Currency</label>
      <select id="cursel" class="input" value={currency} onchange={(e) => saveCurrency(e.target.value)} disabled={busy === 'currency'}>
        {#each choices as [code, label] (code)}<option value={code}>{label}</option>{/each}
      </select></div>
    <div class="ah-field"><label for="kwh">Price of electricity</label>
      <div class="row">
        <span>{sign}</span>
        <input id="kwh" class="input price" type="number" step="0.01" min="0" bind:value={rate} placeholder="0.15" aria-label="Price per kWh" />
        <span class="ah-muted">per kWh</span>
        <button type="button" class="btn btn-primary btn-sm" onclick={saveRate} disabled={busy === 'rate'}>{busy === 'rate' ? 'Saving' : 'Save'}</button>
      </div></div>
    {#if rateMsg}<p class={rateMsg.kind} role="status">{rateMsg.text}</p>{/if}
  {/if}
</section>

{#if t}
  <section class="ah-glass ah-card" data-testid="price-times">
    <h2 class="ah-card-title">Electricity by time of day</h2>
    <p class="ah-muted">For a contract with a night price. A print's cost is counted over the hours it ran; outside these times the price of electricity above is used.</p>
    <label class="opt"><input type="checkbox" bind:checked={t.byTime} /> <span>Other prices at some times</span></label>
    {#if t.byTime}
      {#each t.slots as x, i (x)}
        <div class="row">
          <input class="input" type="time" bind:value={x.from} aria-label="From" /> <span class="ah-muted">to</span>
          <input class="input" type="time" bind:value={x.to} aria-label="To" /> <span>{sign}</span>
          <input class="input price" type="number" min="0" step="0.01" bind:value={x.price} aria-label="Price per kWh" /> <span class="ah-muted">per kWh</span>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => t.slots.splice(i, 1)}>Remove</button>
        </div>
      {/each}
      {#if t.slots.length < 12}<button type="button" class="btn btn-ghost btn-sm add" onclick={() => t.slots.push({ from: '23:00', to: '07:00', price: '' })}>Add a time</button>{/if}
    {/if}
    <div class="row"><button type="button" class="btn btn-primary btn-sm" onclick={saveTimes} disabled={busy === 'times'}>{busy === 'times' ? 'Saving' : 'Save'}</button>
      {#if timeMsg}<span class={timeMsg.kind} role="status">{timeMsg.text}</span>{/if}</div>
  </section>
{/if}

<style>
  .cur { max-width: 260px; }
  .opt { display: flex; align-items: center; gap: 8px; }
  .opt input { width: auto; accent-color: var(--ah-accent); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row .input { width: auto; }
  .row .price { max-width: 110px; }
  .add { align-self: flex-start; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
