<script>
  // Settings, System: how the machine the farm runs on is doing now.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { bytes } from '#lib/sensors.js';

  let now = $state(null), info = $state(null), err = $state('');
  async function load() {
    try { now = await api.systemLive(); err = ''; }
    catch (e) { err = e.message || 'The machine could not be read. Try again.'; }
  }
  onMount(() => {
    load(); api.systemInfo().then((x) => (info = x)).catch(() => {});
    const t = setInterval(() => { if (!document.hidden) load(); }, 5000);
    return () => clearInterval(t);
  });
  const speed = (n) => (n == null ? 'One moment' : `${bytes(n)}/s`);
  const meters = $derived(now ? [
    ['Processor', now.cpu.percent, `${Math.round(now.cpu.percent)}%`, `${now.cpu.count} cores${now.cpu.load == null ? '' : `, load ${now.cpu.load}`}`],
    ['Memory', now.memory.percent_used, `${Math.round(now.memory.percent_used)}%`, `${bytes(now.memory.used_bytes)} of ${bytes(now.memory.total_bytes)}`],
    ['Disk', now.disk.percent_used, `${Math.round(now.disk.percent_used)}%`, `${bytes(now.disk.free_bytes)} free of ${bytes(now.disk.total_bytes)}`]
  ] : []);
</script>

<section class="ah-glass ah-card" aria-label="System">
  <h2 class="ah-card-title">How the machine is doing</h2>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#if now}
    <div class="tiles">
      {#each meters as [name, percent, value, sub] (name)}
        <div class="ah-panel tile">
          <span class="muted">{name}</span><b class:hot={percent >= 90}>{value}</b>
          <div class="bar" role="meter" aria-label={name} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(percent)}><i class:hot={percent >= 90} style="width:{Math.min(100, percent)}%"></i></div>
          <span class="sub muted">{sub}</span>
        </div>
      {/each}
      <div class="ah-panel tile">
        <span class="muted">Processor temperature</span>
        {#if now.cpu.temperature_c != null}<b class:hot={now.cpu.temperature_c >= 85}>{Math.round(now.cpu.temperature_c)}°C</b>
        {:else}<b class="none">Not reported</b><span class="sub muted">Normal on a virtual machine.</span>{/if}
      </div>
      <div class="ah-panel tile">
        <span class="muted">Network</span>
        <b class="net">{speed(now.network.received_per_second)} in</b><b class="net">{speed(now.network.sent_per_second)} out</b>
        <span class="sub muted">{now.network.scope === 'container' ? "The farm's own traffic: printers, cameras and files." : 'The whole machine.'}</span>
      </div>
    </div>
  {:else if !err}<p class="ah-muted">One moment</p>{/if}
  {#if info}
    <div class="kv">
      <div><span>Engine</span>{info.app?.version}</div>
      <div><span>Running for</span>{info.system?.uptime_formatted}</div>
      <div><span>System</span>{info.system?.platform} {info.system?.platform_release} ({info.system?.architecture})</div>
      <div><span>Database</span>{info.database?.version}, {info.storage?.database_size_formatted}</div>
      <div><span>Print history</span>{info.storage?.archive_size_formatted}</div>
      <div><span>Printers connected</span>{info.printers?.connected} of {info.printers?.total}</div>
    </div>
  {/if}
</section>

<style>
  p { margin: 0; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 11px; }
  .tile { display: flex; flex-direction: column; gap: 4px; } .tile b { font-size: calc(21px * var(--ophq-text-scale, 1)); font-weight: 600; } .tile .net { font-size: calc(14.5px * var(--ophq-text-scale, 1)); } .tile .none { font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .bar { height: 6px; border-radius: 3px; background: rgba(127, 127, 127, 0.25); overflow: hidden; } .bar i { display: block; height: 100%; background: var(--ophq-accent); }
  .hot { color: var(--ophq-danger); } .bar i.hot { background: var(--ophq-danger); } .sub { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .kv div { display: grid; grid-template-columns: 180px 1fr; gap: 14px; padding: 4px 0; font-size: calc(12.5px * var(--ophq-text-scale, 1)); } .kv span { color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); }
</style>
