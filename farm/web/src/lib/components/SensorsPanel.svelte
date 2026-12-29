<script>
  // Settings, Sensors: what the farm reads from Home Assistant, the MQTT broker and ESPHome devices, by printer and by place.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { SOURCES, alertText, grouped, reading, source } from '#lib/sensors.js';
  import SensorDialog from '#lib/components/SensorDialog.svelte';
  import SensorSources from '#lib/components/SensorSources.svelte';

  let rows = $state(null), printers = $state([]), places = $state([]), err = $state('');
  let editing = $state(null), sources = $state(false);
  const groups = $derived(grouped(rows || [], printers, places));

  async function load() {
    try { rows = await api.sensors(); err = ''; }
    catch (e) { err = e.message || 'The sensors could not be read. Try again.'; }
  }
  async function names() {
    [printers, places] = await Promise.all([api.printers().catch(() => []), api.spoolLocations().catch(() => [])]);
  }
  onMount(() => {
    load(); names();
    const t = setInterval(() => { if (!document.hidden && !editing && !sources) load(); }, 15000);
    return () => clearInterval(t);
  });
</script>

<section class="card card-pad" aria-label="Sensors">
  <div class="head">
    <div><h3>Sensors</h3><p class="muted">A door, a temperature, a dry box: read from Home Assistant, an ESPHome device, or a topic on your MQTT broker. An alert can hold a printer's jobs until it is over.</p></div>
    <div class="actions">
      <button class="btn btn-ghost btn-sm" onclick={() => (sources = true)}>Connections</button>
      <button class="btn btn-primary btn-sm" onclick={() => (editing = {})}>Add a sensor</button>
    </div>
  </div>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#if rows && !rows.length}<p class="muted">No sensors yet.</p>{/if}
  {#each groups as g (g.key)}
    <h4>{g.name}</h4>
    <div class="tiles">
      {#each g.rows as s (s.id)}
        <button class="tile" class:alert={s.alerting} class:away={!s.reachable} onclick={() => (editing = s)} aria-label="{s.name}: {reading(s)}. Change">
          <span class="muted">{s.name}</span>
          <b>{reading(s)}</b>
          <span class="sub muted">{alertText(s) || SOURCES[source(s.entity_id).from]}{s.block_print ? ', holds jobs' : ''}</span>
        </button>
      {/each}
    </div>
  {/each}
</section>

{#if editing}<SensorDialog sensor={editing} {printers} {places} onclose={() => (editing = null)} ondone={() => { editing = null; load(); names(); }} />{/if}
{#if sources}<SensorSources onclose={() => { sources = false; load(); }} />{/if}

<style>
  .head { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; align-items: flex-start; }
  .head > div:first-child { flex: 1 1 320px; } .actions { display: flex; gap: 0.5rem; }
  h3 { margin: 0 0 0.25rem; } h4 { margin: 1.1rem 0 0.5rem; font-size: 0.95rem; } p { margin: 0; font-size: 0.88rem; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 0.6rem; }
  .tile { display: flex; flex-direction: column; gap: 0.15rem; text-align: left; font: inherit; color: inherit; cursor: pointer; padding: 0.7rem 0.85rem; border: 1px solid var(--ophq-border); border-radius: 12px; background: transparent; }
  .tile:hover { border-color: var(--ophq-accent); } .tile b { font-size: 1.25rem; font-weight: 600; } .sub { font-size: 0.78rem; }
  .alert { border-color: var(--ophq-danger); } .alert b { color: var(--ophq-danger); } .away b { font-size: 0.95rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); }
</style>
