<script>
  import Icon from '#lib/components/AppIcon.svelte';
  // OpenPrintHQ Farm, locate an offline printer on the network and relink it.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { relocate, relink, canAutoRelocate, markAutoRelocate } from '#lib/relocate.js';
  import { api } from '#lib/api.js';
  import { KIND_LABEL } from '#lib/networkScan.js';

  // `printer` must carry: id, name, ip_address, serial_number, mac_address,
  // connection_type. `auto` runs one scan automatically (rate-limited).
  let { printer, auto = false, compact = false, onrelinked } = $props();

  let phase = $state('idle');   // idle | scanning | found | candidate | offline | error
  let result = $state(null);    // { device, newIp, changed } | { devices }
  let busy = $state(false);     // a relink/reconnect in flight
  let err = $state(null);
  let started = false;
  let typed = $state('');       // the address somebody typed
  const kind = $derived(KIND_LABEL[String(printer?.connection_type || 'bambu').toLowerCase()] || 'Such');

  async function locate() {
    if (busy || phase === 'scanning') return;
    phase = 'scanning'; err = null; result = null;
    try {
      const r = await relocate(printer, api);
      if (r.status === 'found') { result = r; phase = 'found'; }
      else if (r.status === 'candidate') { result = r; phase = 'candidate'; }
      else { result = r; phase = 'offline'; }
    } catch (e) {
      err = e?.message || 'scan failed'; phase = 'error';
    }
  }

  async function doRelink(device) {
    busy = true; err = null;
    try {
      await relink(printer, device, api);
      onrelinked?.(device.ip_address);
      phase = 'idle'; result = null; typed = '';
    } catch (e) {
      err = e?.message || 'The address could not be saved.'; phase = 'error';
    } finally { busy = false; }
  }

  // Auto-locate once when mounted for an offline printer (rate-limited).
  $effect(() => {
    if (auto && !started && printer?.id != null && canAutoRelocate(printer.id)) {
      started = true; markAutoRelocate(printer.id); locate();
    }
  });
</script>

{#snippet byHand()}
  <form class="byhand" onsubmit={(e) => { e.preventDefault(); if (typed.trim()) doRelink({ ip_address: typed.trim() }); }}>
    <label for="new-address-{printer.id}">Or type its new address</label>
    <input id="new-address-{printer.id}" class="input" placeholder={printer.ip_address} bind:value={typed} autocomplete="off" />
    <button class="btn btn-sm" disabled={busy || !typed.trim()}>{busy ? 'Saving' : 'Use it'}</button>
  </form>
{/snippet}

<div class="locate" class:compact>
  {#if phase === 'idle'}
    <button class="btn btn-ghost btn-sm" onclick={locate}><Icon name="target" size={15} />Locate on the network</button>
  {:else if phase === 'scanning'}
    <span class="row muted"><span class="spin" aria-hidden="true"></span> Searching the network for {printer.name}</span>
  {:else if phase === 'found'}
    {#if result.changed}
      <div class="prompt">
        <span class="msg"><b>{printer.name}</b> found at a new address <span class="mono">{result.newIp}</span> (was <span class="mono">{printer.ip_address}</span>). Its IP changed, relink this printer to it?</span>
        <div class="acts">
          <button class="btn btn-primary btn-sm" onclick={() => doRelink(result.device)} disabled={busy}>{busy ? 'Relinking' : `Relink to ${result.newIp}`}</button>
          <button class="btn btn-ghost btn-sm" onclick={() => (phase = 'idle')} disabled={busy}>Dismiss</button>
        </div>
      </div>
    {:else}
      <div class="prompt">
        <span class="msg"><b>{printer.name}</b> is reachable at <span class="mono">{result.newIp}</span> but the connection dropped. Reconnect?</span>
        <div class="acts">
          <button class="btn btn-primary btn-sm" onclick={() => doRelink(result.device)} disabled={busy}>{busy ? 'Reconnecting' : 'Reconnect'}</button>
          <button class="btn btn-ghost btn-sm" onclick={() => (phase = 'idle')} disabled={busy}>Dismiss</button>
        </div>
      </div>
    {/if}
  {:else if phase === 'candidate'}
    <div class="prompt">
      <span class="msg">{result.devices.length === 1 ? `One ${kind} printer on the network is` : `${result.devices.length} ${kind} printers on the network are`} not in the farm. Is {result.devices.length === 1 ? 'this' : 'one of these'} <b>{printer.name}</b>?</span>
      <div class="cands">
        {#each result.devices as d}
          <button class="cand" onclick={() => doRelink(d)} disabled={busy}>
            <span class="cn">{d.name || `${kind} printer`}</span>
            <span class="mono muted tiny">{d.ip_address}{#if d.mac} · {d.mac}{/if}</span>
          </button>
        {/each}
      </div>
      <button class="btn btn-ghost btn-sm" onclick={() => (phase = 'idle')} disabled={busy}>None of these</button>
      {@render byHand()}
    </div>
  {:else if phase === 'offline'}
    <div class="prompt">
      <span class="msg">{result?.kind === 'unscanned' ? `A scan can't recognize ${printer.name}.` : `${printer.name} was not found on its network. It is probably off, or on another network.`} {#if result?.kind !== 'unscanned'}<button class="link" onclick={locate}>Scan again</button>{/if}</span>
      {@render byHand()}
    </div>
  {:else if phase === 'error'}
    <span class="row err">{err} <button class="link" onclick={locate}>Retry</button></span>
  {/if}
</div>

<style>
  .locate { font-size: 0.9rem; }
  .row { display: inline-flex; align-items: center; gap: 0.45rem; }
  .prompt { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.8rem 0.9rem; border: 1px solid var(--ophq-primary); border-radius: var(--radius-sm); background: var(--ophq-primary-dim); }
  .compact .prompt { padding: 0.6rem 0.7rem; }
  .msg { line-height: 1.5; }
  .acts { display: flex; gap: 0.5rem; }
  .byhand { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .byhand .input { width: 14rem; max-width: 100%; }
  .cands { display: flex; flex-direction: column; gap: 0.4rem; }
  .cand { display: flex; flex-direction: column; gap: 0.1rem; text-align: left; padding: 0.5rem 0.7rem; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); cursor: pointer; }
  .cand:hover:not(:disabled) { border-color: var(--ophq-primary); }
  .cn { font-weight: 600; }
  .tiny { font-size: 0.78rem; }
  .link { background: none; border: none; color: var(--ophq-primary-2); cursor: pointer; padding: 0; font: inherit; text-decoration: underline; }
  .err { color: var(--ophq-danger); }
  .spin { width: 13px; height: 13px; border: 2px solid var(--ophq-border); border-top-color: var(--ophq-primary); border-radius: 50%; display: inline-block; animation: sp 0.8s linear infinite; }
  @keyframes sp { to { transform: rotate(360deg); } }
</style>
