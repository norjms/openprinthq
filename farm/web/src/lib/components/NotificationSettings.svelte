<script>
  // OpenPrintHQ Farm, notification channels (Discord/Telegram/email/Pushover/ntfy/webhook)
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { loadHubNav } from '#lib/hubnav.js';

  const TYPES = {
    discord: { label: 'Discord', fields: [['webhook_url', 'Webhook URL', 'text']] },
    telegram: { label: 'Telegram', fields: [['bot_token', 'Bot token', 'text'], ['chat_id', 'Chat ID', 'text']] },
    ntfy: { label: 'ntfy', fields: [['topic', 'Topic', 'text'], ['server', 'Server (optional, default ntfy.sh)', 'text']] },
    pushover: { label: 'Pushover', fields: [['app_token', 'App token', 'text'], ['user_key', 'User key', 'text']] },
    webhook: { label: 'Generic webhook', fields: [['webhook_url', 'URL', 'text']] },
    email: { label: 'Email (SMTP)', fields: [
      ['smtp_server', 'SMTP server', 'text'], ['smtp_port', 'Port', 'number'],
      ['username', 'Username', 'text'], ['password', 'Password', 'password'],
      ['from_email', 'From', 'text'], ['to_email', 'To', 'text']] }
  };
  const EVENTS = [
    ['on_print_complete', 'Print complete'], ['on_print_failed', 'Print failed'],
    ['on_print_stopped', 'Print stopped'], ['on_print_start', 'Print start'],
    ['on_print_progress', 'Progress (25/50/75%)'], ['on_printer_offline', 'Printer offline'],
    ['on_printer_error', 'Printer error'], ['on_ai_failure_detection', 'AI failure detected'],
    ['on_filament_low', 'Filament low'], ['on_maintenance_due', 'Maintenance due'],
    ['on_plate_not_empty', 'Something on the plate before a print'], ['on_plate_clear_required', 'Plate waits to be cleared'],
    ['on_ams_humidity_high', 'AMS humidity high'], ['on_ams_drying_suspended', 'AMS drying gave up'],
    ['on_ha_sensor_alert', "A printer's sensor past its limit"], ['on_location_ha_sensor_alert', "A storage place's sensor past its limit"]
  ];
  // Kinds that no box here names and that the engine turns on by itself.
  const UNSEEN = ['on_billing_charge_failed', 'on_print_confirm_request'];
  // The hub's own channel: it brings printer trouble and ended prints to the hub's alerts.
  // Known by the list of events that only the hub gives its link: the engine shows no webhook's address, not even to an owner.
  const isHub = (p) => p.provider_type === 'webhook' && Array.isArray(p.config?.hub_events);

  let providers = $state([]);
  let loading = $state(true);
  let adding = $state(false);
  let editing = $state(null);   // the id of the channel being changed
  let busy = $state(null);
  let msg = $state(null);
  let f = $state(newForm());

  function newForm() {
    return { name: '', provider_type: 'discord', config: {},
      on_print_complete: true, on_print_failed: true, on_print_stopped: true };
  }
  async function load() {
    loading = true;
    try { providers = await api.notifProviders(); } catch { providers = []; }
    finally { loading = false; }
  }
  let fromHub = $state(false);       // the hub has ways of its own, under Connections
  onMount(() => { load(); loadHubNav().then((n) => (fromHub = !!n.fromHub)); });

  function edit(p) {
    editing = p.id; adding = true; msg = null;
    f = { name: p.name, provider_type: p.provider_type, config: { ...(p.config || {}) }, ...Object.fromEntries(EVENTS.map(([k]) => [k, !!p[k]])) };
  }
  function close() { adding = false; editing = null; f = newForm(); }
  async function save() {
    if (!f.name.trim()) { msg = { kind: 'err', text: 'Name required.' }; return; }
    busy = 'save'; msg = null;
    try {
      // Every kind is said, also the ones without a tick: what is left out the engine turns on by itself.
      const body = { name: f.name.trim(), provider_type: f.provider_type, config: f.config };
      for (const [k] of EVENTS) body[k] = !!f[k];
      if (editing) await api.notifUpdate(editing, body);
      else await api.notifCreate({ ...body, enabled: true, ...Object.fromEntries(UNSEEN.map((k) => [k, false])) });
      msg = { kind: 'ok', text: editing ? 'Channel saved.' : 'Channel added.' };
      close();
      await load();
    } catch (e) { msg = { kind: 'err', text: e.message || 'could not save the channel' }; }
    finally { busy = null; }
  }
  async function toggle(p) {
    busy = p.id;
    try { await api.notifUpdate(p.id, { enabled: !p.enabled }); await load(); }
    catch (e) { msg = { kind: 'err', text: e.message || 'update failed' }; }
    finally { busy = null; }
  }
  async function test(p) {
    busy = p.id; msg = null;
    try {
      const a = await api.notifTest(p.id);     // a normal answer can still say that nothing arrived
      msg = a?.success === false ? { kind: 'err', text: `${p.name} did not take the test: ${a.message || 'no reason given'}` } : { kind: 'ok', text: `Test sent to ${p.name}.` };
    }
    catch (e) { msg = { kind: 'err', text: e.message || 'test failed' }; }
    finally { busy = null; }
  }
  async function del(p) {
    if (!confirm(`Delete ${p.name}? It gets no more messages.`)) return;
    busy = p.id;
    try { await api.notifDelete(p.id); await load(); }
    catch (e) { msg = { kind: 'err', text: e.message || 'delete failed' }; }
    finally { busy = null; }
  }
  const enabledEvents = (p) => EVENTS.filter(([k]) => p[k]).map(([, l]) => l);
</script>

<div class="ah-glass ah-card notif">
  <div class="nh">
    <h2 class="ah-card-title">Print events to other services</h2>
    <button class="btn btn-ghost btn-sm" onclick={() => (adding ? close() : (adding = true))}>{adding ? 'Close' : 'Add another way'}</button>
  </div>
  <p class="ah-muted">The OpenPrintHQ phone app is the normal way to get alerts and needs nothing here. The farm can also send print events to Discord, Telegram, email, Pushover, ntfy or a webhook.{#if fromHub} ntfy, Telegram and Slack can also be set up under Connections, for everything the hub alerts about. Use one of the two for each service, or you hear about every print twice.{/if}</p>

  {#if adding}
    <div class="form">
      <div class="frow">
        <div class="fld grow"><label for="nn">Name</label><input id="nn" class="input" bind:value={f.name} placeholder="My Discord" /></div>
        <div class="fld"><label for="nt">Type</label>
          <select id="nt" class="input" disabled={!!editing} bind:value={f.provider_type} onchange={() => (f.config = {})}>
            {#each Object.entries(TYPES) as [k, v]}<option value={k}>{v.label}</option>{/each}
            {#if !TYPES[f.provider_type]}<option value={f.provider_type}>{f.provider_type}</option>{/if}
          </select>
        </div>
      </div>
      <div class="cfg">
        {#each TYPES[f.provider_type]?.fields || [] as [key, label, type]}
          <div class="fld"><label for={'c-' + key}>{label}</label>
            <input id={'c-' + key} class="input" {type} value={f.config[key] ?? ''} oninput={(e) => (f.config = { ...f.config, [key]: e.target.value })} />
          </div>
        {/each}
      </div>
      <span class="evh">Notify on</span>
      <div class="events">
        {#each EVENTS as [key, label]}
          <label class="ev"><input type="checkbox" checked={!!f[key]} onchange={(e) => (f[key] = e.target.checked)} /><span>{label}</span></label>
        {/each}
      </div>
      <div class="flex gap"><button class="btn btn-primary btn-sm" onclick={save} disabled={busy === 'save'}>{busy === 'save' ? 'Saving' : editing ? 'Save' : 'Add channel'}</button></div>
    </div>
  {/if}

  {#if loading}
    <p class="ah-muted">Loading</p>
  {:else if providers.length === 0}
    <p class="ah-muted">None set up.</p>
  {:else}
    <div class="plist">
      {#each providers as p (p.id)}
        <div class="prov" class:off={!p.enabled}>
          <div class="pmain">
            <span class="pn">{p.name} <span class="chip mono">{isHub(p) ? 'This hub' : TYPES[p.provider_type]?.label || p.provider_type}</span></span>
            <span class="muted tiny ev-sum">{isHub(p) ? "Brings printer trouble and prints that ended to the hub's alerts. Without it the hub stays silent about them." : enabledEvents(p).join(' · ') || 'no events'}</span>
            {#if p.last_error && !isHub(p) && (!p.last_success || p.last_error_at > p.last_success)}<span class="err tiny ev-sum">Last message failed: {p.last_error}</span>{/if}
          </div>
          <div class="pacts">
            {#if !isHub(p) || !p.enabled}<label class="sw"><input type="checkbox" checked={p.enabled} onchange={() => toggle(p)} disabled={busy === p.id} /><span>on</span></label>{/if}
            <button class="btn btn-ghost btn-xs" onclick={() => test(p)} disabled={busy === p.id}>Test</button>
            {#if !isHub(p)}
            <button class="btn btn-ghost btn-xs" onclick={() => edit(p)} disabled={busy === p.id}>Edit</button>
            <button class="btn btn-ghost btn-xs danger-text" onclick={() => del(p)} disabled={busy === p.id}>Delete</button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}
  {#if msg}<p class={msg.kind === 'ok' ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
</div>

<style>
  .nh { display: flex; align-items: center; justify-content: space-between; }
  .form { border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); padding: 14px; background: var(--ophq-bg-2); display: flex; flex-direction: column; gap: 10px; }
  .frow { display: flex; gap: 11px; flex-wrap: wrap; }
  .fld { display: flex; flex-direction: column; gap: 4px; } .fld.grow { flex: 1; min-width: 180px; }
  .fld label { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .cfg { display: flex; flex-direction: column; gap: 8.5px; }
  .evh { font-size: calc(12px * var(--ophq-text-scale, 1)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); }
  .events { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5.5px; }
  .ev { display: flex; align-items: center; gap: 5.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .ev input, .sw input { width: auto; accent-color: var(--ophq-primary); }
  .plist { display: flex; flex-direction: column; gap: 7px; }
  .prov { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8.5px 11px; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); }
  .prov.off { opacity: 0.55; }
  .pmain { display: flex; flex-direction: column; gap: 3px; }
  .pn { font-weight: 600; font-size: calc(13px * var(--ophq-text-scale, 1)); display: flex; align-items: center; gap: 7px; }
  .chip { font-size: calc(12px * var(--ophq-text-scale, 1)); padding: 0.5px 5.5px; border: 1px solid var(--ophq-border); border-radius: 999px; color: var(--ophq-text-2); }
  .ev-sum { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .pacts { display: flex; align-items: center; gap: 7px; }
  .sw { display: flex; align-items: center; gap: 4px; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .small { font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .btn-xs { padding: 1.5px 7px; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .danger-text { color: var(--ophq-danger); }
  .ok-msg { color: var(--ophq-success); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); margin: 10px 0 0; }
  @media (max-width: 700px) { .events { grid-template-columns: 1fr 1fr; } }
</style>
