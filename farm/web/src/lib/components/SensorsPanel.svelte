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

<section class="ah-glass ah-card" aria-label="Sensors">
  <div class="head">
    <div><h2 class="ah-card-title">Sensors</h2><p class="ah-muted">A door, a temperature, a dry box: read from Home Assistant, an ESPHome device, or a topic on your MQTT broker. An alert can hold a printer's jobs until it is over.</p></div>
    <div class="actions">
      <button class="btn btn-ghost btn-sm" onclick={() => (sources = true)}>Connections</button>
      <button class="btn btn-primary btn-sm" onclick={() => (editing = {})}>Add a sensor</button>
    </div>
  </div>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#if rows && !rows.length}<p class="ah-muted">No sensors yet.</p>{/if}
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
  .head { display: flex; justify-content: space-between; gap: 14px; flex-wrap: wrap; align-items: flex-start; }
  .head > div:first-child { flex: 1 1 320px; } .actions { display: flex; gap: 7px; }
  h4 { margin: 15.5px 0 7px; font-size: calc(13.5px * var(--ophq-text-scale, 1)); } p { margin: 0; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8.5px; }
  .tile { display: flex; flex-direction: column; gap: 2px; text-align: left; font: inherit; color: inherit; cursor: pointer; padding: 10px 12px; border: 1px solid var(--ophq-border); border-radius: 12px; background: transparent; }
  .tile:hover { border-color: var(--ophq-accent); } .tile b { font-size: calc(17.5px * var(--ophq-text-scale, 1)); font-weight: 600; } .sub { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .alert { border-color: var(--ophq-danger); } .alert b { color: var(--ophq-danger); } .away b { font-size: calc(13.5px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); }
</style>
