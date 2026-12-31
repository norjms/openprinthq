<script>
  // Home Assistant, ESPHome devices and the MQTT broker the farm reads sensors from. A saved token, key or password is never shown: it is
  // only sent when a new one is typed.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { brokerAnswers, homeAssistantAnswers } from '#lib/sourceCheck.js';
  import EsphomeDevices from '#lib/components/EsphomeDevices.svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';

  let { onclose = () => {} } = $props();
  const yes = (v) => String(v) === 'true';
  let s = $state(null), token = $state(''), password = $state(''), busy = $state(false), err = $state(''), saved = $state('');
  onMount(async () => {
    try {
      const e = await api.engineSettings();
      s = { ha_enabled: yes(e.ha_enabled), ha_url: e.ha_url || '', has_token: !!e.ha_token, mqtt_enabled: yes(e.mqtt_enabled), mqtt_broker: e.mqtt_broker || '', mqtt_port: e.mqtt_port || 1883, mqtt_username: e.mqtt_username || '', mqtt_use_tls: yes(e.mqtt_use_tls), clears: yes(e.mqtt_plate_clear_commands), has_password: !!e.mqtt_password, prefix: e.mqtt_topic_prefix || 'bambuddy' };
    } catch (e) { err = e.message || 'The settings could not be read. Try again.'; }
  });
  // Saved first, then asked: an address that is off right now can still be the right one.
  async function save(what, part, answers) {
    busy = true; err = ''; saved = '';
    try { await api.updateEngineSettings(part); }
    catch (e) { err = e.message || 'It could not be saved. Try again.'; busy = false; return false; }
    try {
      const r = answers ? await answers() : { ok: true, text: `${what} is no longer used.` };
      if (r.ok) saved = r.text; else err = r.text;
    } catch (e) { err = `${what} is saved, but could not be tested: ${e.message || 'no reason given'}`; }
    busy = false;
    return true;
  }
  const ha = () => save('Home Assistant', { ha_enabled: !!s.ha_url.trim(), ha_url: s.ha_url.trim(), ...(token ? { ha_token: token } : {}) }, s.ha_url.trim() && (() => homeAssistantAnswers(api, s.ha_url.trim(), token))).then((kept) => { if (kept) { s.has_token ||= !!token; token = ''; } });
  const mqtt = () => save('The broker', { mqtt_enabled: !!s.mqtt_broker.trim(), mqtt_broker: s.mqtt_broker.trim(), mqtt_port: Number(s.mqtt_port) || 1883, mqtt_username: s.mqtt_username.trim(), mqtt_use_tls: s.mqtt_use_tls, mqtt_plate_clear_commands: s.clears, ...(password ? { mqtt_password: password } : {}) }, s.mqtt_broker.trim() && (() => brokerAnswers(api))).then((kept) => { if (kept) { s.has_password ||= !!password; password = ''; } });
</script>

<ModalShell title="Connections for sensors" width="560px" {busy} {onclose}>
  {#if s}
    <form onsubmit={(e) => { e.preventDefault(); ha(); }}>
      <h4>Home Assistant</h4>
      <label>Address<input class="input" bind:value={s.ha_url} placeholder="http://homeassistant.local:8123" /></label>
      <label>Long-lived access token<input class="input" type="password" autocomplete="off" bind:value={token} placeholder={s.has_token ? 'One is saved. Type a new one to replace it' : 'From your Home Assistant profile, Security'} /></label>
      <button class="btn btn-primary btn-sm" disabled={busy}>Save and test Home Assistant</button>
    </form>
    <EsphomeDevices />
    <form onsubmit={(e) => { e.preventDefault(); mqtt(); }}>
      <h4>MQTT broker</h4>
      <p class="muted">The farm also tells this broker what its printers do, for Home Assistant and others. Its topics begin with <b>{s.prefix}/</b>, for example {s.prefix}/printers/, the serial number and /status.</p>
      <div class="two"><label>Address<input class="input" bind:value={s.mqtt_broker} placeholder="mqtt.local" /></label><label>Port<input class="input" type="number" min="1" max="65535" bind:value={s.mqtt_port} /></label></div>
      <div class="two even"><label>User name<input class="input" autocomplete="off" bind:value={s.mqtt_username} /></label><label>Password<input class="input" type="password" autocomplete="off" bind:value={password} placeholder={s.has_password ? 'One is saved' : ''} /></label></div>
      <label class="check"><input type="checkbox" bind:checked={s.mqtt_use_tls} /> Encrypted (TLS)</label>
      <label class="check"><input type="checkbox" bind:checked={s.clears} /> A message on this broker may mark a plate as cleared, for a button or a sensor of your own</label>
      <button class="btn btn-primary btn-sm" disabled={busy}>Save and test the broker</button>
    </form>
  {:else if !err}<p class="muted">One moment</p>{/if}
  {#if saved}<p role="status">{saved}</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  form { display: flex; flex-direction: column; gap: 8.5px; align-items: flex-start; margin-bottom: 19.5px; } h4 { margin: 0; } p { margin: 0; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  label { display: flex; flex-direction: column; gap: 3.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); width: 100%; } .check { flex-direction: row; align-items: center; gap: 7px; }
  .two { display: grid; grid-template-columns: 1fr 110px; gap: 8.5px; width: 100%; } .even { grid-template-columns: 1fr 1fr; } .input { width: 100%; } .err { color: var(--ophq-danger); }
</style>
