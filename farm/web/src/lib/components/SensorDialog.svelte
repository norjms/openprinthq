<script>
  // Add or change one sensor. What it reads can't be typed wrong: Home Assistant's are searched, a topic is listened to,
  // and an ESPHome device says what it has.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { untrack } from 'svelte';
  import { api } from '#lib/api.js';
  import { body, source, words } from '#lib/sensors.js';
  import ModalShell from '#lib/components/ModalShell.svelte';

  let { sensor, printers, places, onclose = () => {}, ondone = () => {} } = $props();
  const old = untrack(() => sensor), isNew = !old.id;
  const from = isNew ? { from: 'ha', entity: '' } : source(old.entity_id);
  let f = $state({ name: '', kind: 'binary', device_class: '', unit: '', alert_state: '', alert_above: '', alert_below: '', notify_on_alert: false, block_print: false, topic: '', path: '', entity: '', device: '',
    ...Object.fromEntries(Object.entries(old).map(([k, v]) => [k, v ?? ''])), ...from, printer: isNew ? true : old.printer_id != null });
  let where = $state(isNew ? '' : (old.printer_id != null ? 'p' : 'l') + (old.printer_id ?? old.location_id)), newPlace = $state('');
  let search = $state(''), found = $state(null), heard = $state(null), devices = $state(null), has = $state(null);
  let busy = $state(''), err = $state(''), sure = $state(false);
  const onPrinter = $derived(where.startsWith('p'));
  const alerts = $derived(f.kind === 'numeric' ? f.alert_above !== '' || f.alert_below !== '' : !!f.alert_state);
  const reads = $derived(f.from === 'mqtt' ? !!f.topic.trim() : !!f.entity && source(f.entity).from === f.from);
  const ready = $derived(!!f.name.trim() && reads && !!where && (where !== 'new' || !!newPlace.trim()));

  async function attempt(what, fn) {
    busy = what; err = '';
    try { await fn(); } catch (e) { err = e.message || 'That did not work. Try again.'; } finally { busy = ''; }
  }
  const look = () => attempt('look', async () => { found = await api.sensorEntities(search.trim()); });
  function pick(e) {
    f.entity = e.entity_id; f.kind = e.domain === 'binary_sensor' ? 'binary' : 'numeric';
    f.unit = e.unit_of_measurement || ''; f.device_class = e.device_class || ''; f.name ||= e.friendly_name || '';
  }
  const esphome = () => attempt('devices', async () => {
    f.from = 'esphome'; devices ??= await api.esphomeDevices();
    f.device ||= devices.length === 1 ? devices[0].id : '';
    if (f.device && !has) await ask();
  });
  async function ask() { has = null; has = await api.esphomeEntities(f.device); }
  function take(e) {
    f.entity = e.entity_id; f.kind = e.kind; f.unit = e.unit || ''; f.device_class = e.device_class || ''; f.name ||= e.name;
  }
  if (from.from === 'esphome') esphome();
  const listen = () => attempt('listen', async () => { heard = await api.sensorTopic(f.topic.trim()); if (heard.fields.length === 1) choose(heard.fields[0]); });
  function choose(x) { f.path = x.path; f.kind = Number.isFinite(Number(x.value)) ? 'numeric' : 'binary'; f.device_class = ''; f.name ||= x.path.split('.').at(-1).replaceAll('_', ' '); }
  const save = () => attempt('save', async () => {
    let place = where.startsWith('l') ? Number(where.slice(1)) : null;
    const send = body({ ...f, printer: onPrinter });
    if (!isNew) await api.saveSensor(old, send);
    else {
      if (where === 'new') place = (await api.addPlace({ name: newPlace.trim() })).id;
      await api.addSensor(onPrinter ? { ...send, printer_id: Number(where.slice(1)) } : { ...send, location_id: place }, onPrinter);
    }
    ondone();
  });
  const remove = () => attempt('remove', async () => { await api.removeSensor(old); ondone(); });
</script>

<ModalShell title={isNew ? 'Add a sensor' : old.name} width="560px" busy={!!busy} {onclose}>
  <div class="form">
    {#if isNew}
      <label>It belongs to
        <select class="input" bind:value={where}>
          <option value="" disabled>Choose a printer or a place</option>
          <optgroup label="Printers">{#each printers as p (p.id)}<option value={'p' + p.id}>{p.name}</option>{/each}</optgroup>
          <optgroup label="Places">{#each places as p (p.id)}<option value={'l' + p.id}>{p.name}</option>{/each}<option value="new">A new place</option></optgroup>
        </select></label>
      {#if where === 'new'}<label>Name of the place<input class="input" bind:value={newPlace} maxlength="100" placeholder="Dry box" /></label>{/if}
    {/if}
    <div class="ah-seg" role="group" aria-label="Read from">
      <button type="button" aria-pressed={f.from === 'ha'} onclick={() => (f.from = 'ha')}>Home Assistant</button>
      <button type="button" aria-pressed={f.from === 'esphome'} onclick={esphome}>ESPHome</button>
      <button type="button" aria-pressed={f.from === 'mqtt'} onclick={() => (f.from = 'mqtt')}>MQTT topic</button>
    </div>
    {#if f.from === 'ha'}
      {#if f.entity && source(f.entity).from === 'ha'}<p>Reads <code>{f.entity}</code></p>{/if}
      <form class="row" onsubmit={(e) => { e.preventDefault(); look(); }}>
        <input class="input" aria-label="Search Home Assistant" bind:value={search} placeholder="Search Home Assistant, such as humidity" />
        <button class="btn btn-ghost btn-sm" disabled={!!busy}>{busy === 'look' ? 'Searching' : 'Search'}</button>
      </form>
      {#if found}<ul>{#each found.slice(0, 50) as e (e.entity_id)}
        <li><button type="button" class:on={f.entity === e.entity_id} onclick={() => pick(e)}><span>{e.friendly_name || e.entity_id}</span><span class="muted">{e.state ?? ''} {e.unit_of_measurement ?? ''}</span></button></li>
      {:else}<li class="muted none">Nothing found.</li>{/each}</ul>{/if}
    {:else if f.from === 'esphome'}
      {#if devices?.length}
        <label>Device<select class="input" bind:value={f.device} onchange={() => attempt('devices', ask)}>
          <option value="" disabled>Choose a device</option>
          {#each devices as d (d.id)}<option value={d.id}>{d.name}</option>{/each}</select></label>
      {:else if devices}<p class="muted">No ESPHome device yet. Close this, press Connections and add one.</p>{/if}
      {#if busy === 'devices'}<p class="muted">Asking the device</p>{/if}
      {#if has}<ul>{#each has as e (e.entity_id)}
        <li><button type="button" class:on={f.entity === e.entity_id} onclick={() => take(e)}><span>{e.name}</span><span class="muted">{e.state ?? 'No value yet'} {e.state != null && e.unit ? e.unit : ''}</span></button></li>
      {:else}<li class="muted none">This device has no sensors.</li>{/each}</ul>{/if}
    {:else}
      <form class="row" onsubmit={(e) => { e.preventDefault(); listen(); }}>
        <input class="input" aria-label="Topic" bind:value={f.topic} placeholder="zigbee2mqtt/dry box" maxlength="200" />
        <button class="btn btn-ghost btn-sm" disabled={!!busy || !f.topic.trim()}>{busy === 'listen' ? 'Listening' : 'Listen'}</button>
      </form>
      {#if heard && !heard.received}<p class="muted">Nothing arrived in 5 seconds. Some devices send only when something changes. You can still name the value yourself.</p>{/if}
      {#if heard?.fields.length}<ul>{#each heard.fields as x (x.path)}
        <li><button type="button" class:on={f.path === x.path} onclick={() => choose(x)}><span>{x.path || 'The whole message'}</span><span class="muted">{x.value}</span></button></li>{/each}</ul>
      {:else}<label>Value in the message<input class="input" bind:value={f.path} placeholder="Empty for the whole message" maxlength="100" /></label>{/if}
      <label>It is<select class="input" bind:value={f.kind}><option value="numeric">A number</option><option value="binary">On or off</option></select></label>
    {/if}
    <div class="two">
      <label>Name<input class="input" bind:value={f.name} maxlength="100" /></label>
      {#if f.kind === 'numeric'}<label>Unit<input class="input" bind:value={f.unit} maxlength="16" placeholder="%" /></label>{/if}
    </div>
    {#if f.kind === 'numeric'}
      <div class="two"><label>Alert below<input class="input" type="number" step="any" bind:value={f.alert_below} /></label><label>Alert above<input class="input" type="number" step="any" bind:value={f.alert_above} /></label></div>
    {:else}
      <label>Alert when<select class="input" bind:value={f.alert_state}><option value="">Never</option><option value="on">{words(f)[0]}</option><option value="off">{words(f)[1]}</option></select></label>
    {/if}
    {#if alerts}
      <label class="check"><input type="checkbox" bind:checked={f.notify_on_alert} /> Send a notification when it begins</label>
      {#if f.notify_on_alert}<p class="muted">The hub shows it under Alerts and sends it to the phones and channels picked there. A farm channel of your own gets it when "sensor past its limit" is ticked on it.</p>{/if}
      {#if onPrinter}<label class="check"><input type="checkbox" bind:checked={f.block_print} /> Hold this printer's jobs until it is over</label>{/if}
    {/if}
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </div>
  {#snippet footer()}
    {#if !isNew}<button class="btn btn-ghost btn-sm" disabled={!!busy} onclick={() => (sure ? remove() : (sure = true))}>{sure ? 'Yes, remove it' : 'Remove'}</button>{/if}
    <button class="btn btn-primary btn-sm" disabled={!!busy || !ready} onclick={save}>{busy === 'save' ? 'Saving' : 'Save'}</button>
  {/snippet}
</ModalShell>

<style>
  .form { display: flex; flex-direction: column; gap: 10.5px; } p { margin: 0; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  label { display: flex; flex-direction: column; gap: 3.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); } .check { flex-direction: row; align-items: center; gap: 7px; }
  .row { display: flex; gap: 7px; } .row .input { flex: 1; min-width: 0; } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8.5px; }
  .input { width: 100%; } .ah-seg { align-self: flex-start; }
  ul { list-style: none; margin: 0; padding: 0; max-height: 190px; overflow: auto; border: 1px solid var(--ophq-border); border-radius: 10px; }
  li button { width: 100%; display: flex; justify-content: space-between; gap: 10.5px; padding: 6.5px 10px; background: none; border: 0; color: inherit; font: inherit; font-size: calc(12px * var(--ophq-text-scale, 1)); text-align: left; cursor: pointer; }
  li button:hover, .on { background: var(--ophq-surface-2, rgba(127, 127, 127, 0.15)); } .on { font-weight: 600; } .none { padding: 7px 10px; }
  .err { color: var(--ophq-danger); } code { overflow-wrap: anywhere; }
</style>
