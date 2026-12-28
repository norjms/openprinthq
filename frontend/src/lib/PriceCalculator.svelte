<script>
  // Quotes > Price calculator: pick any model file, the hub slices it and says what it costs and what to ask for it.
  // Nothing is offered to a customer and nothing goes to the farm.
  import { onDestroy } from 'svelte';
  import { api, fmtMoney, fmtTime } from './api.js';
  import { can } from './session.svelte.js';
  import { priceOf } from './priceOf.js';

  let q = $state(null);
  let fault = $state('');
  let busy = $state(false);
  let over = $state(false);
  let ask = $state({ quantity: 1, markup: 1, setup_fee: 0, minimum: 0 });
  let timer = null;
  let input = $state();
  onDestroy(() => clearTimeout(timer));

  async function pick(file) {
    if (!file) return;
    clearTimeout(timer); q = null; fault = ''; busy = true;
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/api/quotes/calculate', { method: 'POST', body: fd, credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'The file could not be read.');
      ask = { quantity: ask.quantity, markup: d.markup, setup_fee: d.setup_fee, minimum: d.minimum };
      q = d; follow();
    } catch (e) { fault = e.message; busy = false; }
    if (input) input.value = '';
  }
  async function follow() {
    if (q.status !== 'slicing') { busy = false; return; }
    timer = setTimeout(async () => {
      try { q = await api.get(`/api/quotes/calculate/${q.id}`); } catch (e) { fault = e.message; busy = false; return; }
      follow();
    }, 2000);
  }
</script>

<div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(300px, 1fr))" data-testid="calculator">
  <div class="panel p-4 flex flex-col gap-3">
    <h2 class="font-semibold">Your file</h2>
    {#if can('slice')}
      <button type="button" class={["drop", { over }]} disabled={busy} onclick={() => input.click()}
        ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} ondrop={(e) => { e.preventDefault(); over = false; pick(e.dataTransfer.files[0]); }}>
        {busy ? 'Slicing it...' : 'Pick an STL, 3MF or OBJ file, or drop one here'}</button>
      <input class="hidden" type="file" accept=".stl,.3mf,.obj" aria-label="Model file" bind:this={input} onchange={(e) => pick(e.currentTarget.files[0])} />
    {:else}<p class="text-sm muted">Working out a price takes the permission "Slice".</p>{/if}
    {#if fault || q?.status === 'failed'}<p role="alert" style="color: var(--ah-chip-bad-text)">{fault || q.error}</p>{/if}
    {#if q}
      <div class="font-medium break-all">{q.filename}</div>
      {#if q.status === 'ready'}<div class="text-sm muted">{q.size_mm ? `${q.size_mm.join(' x ')} mm, ` : ''}{fmtTime(q.time_s)} on {q.printer}</div>{/if}
      {#if q.previews[0]}<img src={q.previews[0]} alt="Sliced preview" class="w-full rounded-lg" style="background: var(--panel-2); max-height: 220px; object-fit: contain" />{/if}
    {/if}
  </div>
  <div class="panel p-4 flex flex-col gap-3">
    <h2 class="font-semibold">What you ask</h2>
    <div class="grid grid-cols-2 gap-3">
      <label><span class="lbl">Pieces</span><input class="input" type="number" min="1" step="1" bind:value={ask.quantity} /></label>
      <label><span class="lbl">Markup (x)</span><input class="input" type="number" min="1" step="0.1" bind:value={ask.markup} /></label>
      <label><span class="lbl">Setup fee</span><input class="input" type="number" min="0" step="0.5" bind:value={ask.setup_fee} /></label>
      <label><span class="lbl">Never below</span><input class="input" type="number" min="0" step="0.5" bind:value={ask.minimum} /></label>
    </div>
    <p class="text-xs muted">They start as they are set for the store's quotes. Changing them here changes nothing there.</p>
  </div>
</div>
{#if q?.status === 'ready'}
  <div class="panel p-4 scroll-x mt-4">
    <table class="grid">
      <thead><tr><th>Material</th><th class="text-right">Filament each</th><th class="text-right">Filament cost</th><th class="text-right">Machine cost</th><th class="text-right">Cost each</th><th class="text-right">Price each</th><th class="text-right">Price for {ask.quantity || 1}</th><th class="text-right">You keep</th></tr></thead>
      <tbody>
        {#each q.materials as m}
          {@const r = priceOf(m, ask)}
          <tr><td class="font-medium">{m.label}<div class="text-xs muted">{fmtMoney(m.price_per_kg)} per kg</div></td><td class="text-right">{m.grams} g</td><td class="text-right">{fmtMoney(m.material_cost)}</td>
            <td class="text-right">{fmtMoney(m.machine_cost)}</td><td class="text-right">{fmtMoney(r.cost)}</td><td class="text-right">{fmtMoney(r.unit)}</td>
            <td class="text-right font-semibold">{fmtMoney(r.total)}{#if r.minimum}<div class="text-xs muted">the lowest you take</div>{/if}</td><td class="text-right">{fmtMoney(r.earns)}</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="text-xs muted mt-2">It was sliced once, laid flat, for {q.printer}. Other materials scale its grams by how heavy they are. Materials and their prices are under Settings here; the machine's hourly price is under Slicing, Printers. The file is deleted after 7 days.</p>
  </div>
{/if}

<style>
  .drop { border: 1.5px dashed var(--ah-field-line); border-radius: 12px; padding: 26px 14px; text-align: center; }
  .drop.over { border-color: var(--ah-accent); }
</style>
