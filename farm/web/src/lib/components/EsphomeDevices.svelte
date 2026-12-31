<script>
  // The ESPHome devices sensors are read from, asked directly. A saved key is never shown.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let list = $state(null), f = $state(null), busy = $state(false), err = $state(''), sure = $state(0);
  async function attempt(fn) {
    busy = true; err = '';
    try { await fn(); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = false; }
  }
  const load = async () => { list = await api.esphomeDevices(); };
  onMount(() => { attempt(load); });
  const open = (d) => { err = ''; sure = 0; f = { id: d?.id, name: d?.name || '', host: d?.host || '', port: d?.port || 6053, key: '', has_key: !!d?.has_key, drop: false }; };
  const save = () => attempt(async () => {
    const body = { name: f.name.trim(), host: f.host.trim(), port: Number(f.port) || 6053, ...(f.drop ? { encryption_key: '' } : f.key.trim() ? { encryption_key: f.key.trim() } : {}) };
    if (f.id) await api.saveEsphomeDevice(f.id, body); else await api.addEsphomeDevice(body);
    f = null; await load();
  });
  const remove = (d) => (sure === d.id ? attempt(async () => { sure = 0; await api.removeEsphomeDevice(d.id); await load(); }) : (sure = d.id));
</script>

<section aria-label="ESPHome devices">
  <h4>ESPHome devices</h4>
  <p class="muted">Read directly, without Home Assistant. The farm only reads them and never switches anything.</p>
  {#each list || [] as d (d.id)}
    <div class="device">
      <div><b>{d.name}</b> <span class="muted">{d.host}{d.port === 6053 ? '' : ':' + d.port}</span><span class="state" class:bad={!d.connected}>{d.connected ? 'Connected' : d.problem}</span></div>
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy} aria-label="Change {d.name}" onclick={() => open(d)}>Change</button>
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy} aria-label="Remove {d.name}" onclick={() => remove(d)}>{sure === d.id ? 'Yes, remove it' : 'Remove'}</button>
    </div>
  {/each}
  {#if f}
    <form onsubmit={(e) => { e.preventDefault(); save(); }}>
      <label>Device name<input class="input" bind:value={f.name} maxlength="100" placeholder="Dry box" /></label>
      <div class="two"><label>Device address<input class="input" bind:value={f.host} maxlength="253" placeholder="192.0.2.70 or drybox.local" /></label><label>Port<input class="input" type="number" min="1" max="65535" bind:value={f.port} /></label></div>
      <label>Encryption key<input class="input" type="password" autocomplete="off" disabled={f.drop} bind:value={f.key} placeholder={f.has_key ? 'One is saved. Type a new one to replace it' : 'From its ESPHome configuration, under api'} /></label>
      {#if f.has_key}<label class="check"><input type="checkbox" bind:checked={f.drop} /> The device has no key any more</label>{/if}
      <div class="row"><button class="btn btn-primary btn-sm" disabled={busy || !f.name.trim() || !f.host.trim()}>{busy ? 'Asking the device' : f.id ? 'Save the device' : 'Add the device'}</button>
        <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={() => (f = null)}>Cancel</button></div>
    </form>
  {:else if list}<button type="button" class="btn btn-ghost btn-sm" onclick={() => open()}>Add an ESPHome device</button>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</section>

<style>
  section, form { display: flex; flex-direction: column; gap: 8.5px; align-items: flex-start; width: 100%; } section { margin-bottom: 19.5px; }
  h4 { margin: 0; } p { margin: 0; font-size: calc(12px * var(--ophq-text-scale, 1)); } .input { width: 100%; }
  label { display: flex; flex-direction: column; gap: 3.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); width: 100%; } .check { flex-direction: row; align-items: center; gap: 7px; }
  .two { display: grid; grid-template-columns: 1fr 110px; gap: 8.5px; width: 100%; } .row { display: flex; gap: 7px; }
  .device { display: flex; gap: 7px; align-items: center; width: 100%; font-size: calc(12.5px * var(--ophq-text-scale, 1)); } .device > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .state { display: block; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); } .bad, .err { color: var(--ophq-danger); }
</style>
