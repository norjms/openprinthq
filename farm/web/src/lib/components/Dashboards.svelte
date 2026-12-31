<script>
  // Settings, Sensors: the read-only token other dashboards use to show the farm (Homepage, Home Assistant, Prometheus).
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { base as basePath } from '#lib/base.js';
  import { api } from '#lib/api.js';

  let token = $state(null);
  let shown = $state(false);
  let busy = $state(false);
  let sure = $state(false);
  let err = $state('');
  let tab = $state('homepage');
  let copied = $state('');
  const origin = typeof window !== 'undefined' ? window.location.origin + basePath : 'https://hub.example.com/apps/farm';
  const summaryUrl = $derived(token ? `${origin}/api/pub/summary?token=${token}` : '');
  const metricsUrl = $derived(token ? `${origin}/api/pub/metrics?token=${token}` : '');

  onMount(async () => { try { token = (await api.integrationToken())?.token || null; } catch (e) { err = e.message || 'The token could not be read.'; } });
  async function renew() {
    if (!sure) { sure = true; return; }
    busy = true; err = ''; sure = false;
    try { token = (await api.regenIntegrationToken())?.token || null; }
    catch (e) { err = e.message || 'The token was not changed.'; }
    finally { busy = false; }
  }
  async function copy(text, which) {
    try { await navigator.clipboard.writeText(text); copied = which; setTimeout(() => (copied = ''), 1500); } catch { /* select it by hand */ }
  }
  const SNIPPETS = $derived({
    homepage: ['Homepage', `- OpenPrintHQ Farm:
    widget:
      type: customapi
      url: ${summaryUrl}
      refreshInterval: 10000
      mappings:
        - field: printers_online
          label: Online
        - field: active_jobs
          label: Printing
        - field: queued
          label: Queued`, 'services.yaml', 'as a custom API widget'],
    ha: ['Home Assistant', `# configuration.yaml
sensor:
  - platform: rest
    name: OpenPrintHQ Farm
    resource: ${summaryUrl}
    value_template: "{{ value_json.printers_online }}"
    json_attributes:
      - printers_total
      - active_jobs
      - queued
      - printers
    scan_interval: 15`, 'configuration.yaml', 'as a REST sensor whose attributes cards and automations can use'],
    prom: ['Prometheus', `# prometheus.yml
scrape_configs:
  - job_name: openprinthq
    scrape_interval: 30s
    metrics_path: ${basePath}/api/pub/metrics
    params:
      token: ["${token || 'YOUR_TOKEN'}"]
    scheme: https
    static_configs:
      - targets: ["${origin.replace(/^https?:\/\//, '').split('/')[0]}"]`, 'prometheus.yml', 'and Grafana can draw it']
  });
</script>

<section class="ah-glass ah-card" data-testid="dashboards">
  <h2 class="ah-card-title">Show the farm on another dashboard</h2>
  <p class="ah-muted">Homepage, Home Assistant and Prometheus read how the farm is doing with this read-only token, without signing in. Keep it private: anyone who has it can read that summary.</p>
  <div class="tokrow">
    <input class="input mono tok" type={shown ? 'text' : 'password'} readonly aria-label="Read-only token" value={token ?? ''} />
    <button type="button" class="btn btn-ghost btn-sm" onclick={() => (shown = !shown)}>{shown ? 'Hide' : 'Show'}</button>
    <button type="button" class="btn btn-ghost btn-sm" onclick={() => copy(token, 'token')} disabled={!token}>{copied === 'token' ? 'Copied' : 'Copy'}</button>
    <button type="button" class="btn btn-ghost btn-sm" onclick={renew} disabled={busy}>{sure ? 'Yes, make a new one' : 'New token'}</button>
  </div>
  {#if sure}<p class="ah-muted" role="status">Everything that uses this token stops until it has the new one.</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#if token}
    <div class="ah-field"><span class="ah-muted">Summary (JSON)</span><code>{shown ? summaryUrl : summaryUrl.replace(token, '...')}</code></div>
    <div class="ah-field"><span class="ah-muted">Metrics (Prometheus)</span><code>{shown ? metricsUrl : metricsUrl.replace(token, '...')}</code></div>
    <div class="ah-seg pick" role="group" aria-label="Dashboard">
      {#each Object.entries(SNIPPETS) as [k, [name]] (k)}<button type="button" aria-pressed={tab === k} onclick={() => (tab = k)}>{name}</button>{/each}
    </div>
    <div class="snip"><button type="button" class="btn btn-ghost btn-xs" onclick={() => copy(SNIPPETS[tab][1], tab)}>{copied === tab ? 'Copied' : 'Copy'}</button><pre>{shown ? SNIPPETS[tab][1] : SNIPPETS[tab][1].replaceAll(token, '...')}</pre></div>
    <p class="ah-muted">Put it in <code>{SNIPPETS[tab][2]}</code>, {SNIPPETS[tab][3]}. Copy takes the token along.</p>
  {/if}
</section>

<style>
  .tokrow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .tok { flex: 1; min-width: 200px; width: auto; }
  .pick { align-self: flex-start; }
  code { overflow-wrap: anywhere; }
  .snip { position: relative; min-width: 0; }
  .snip .btn { position: absolute; top: 8px; right: 8px; background: var(--ah-solid-panel); }
  pre { margin: 0; padding: 12px 14px; overflow-x: auto; border-radius: var(--ah-radius-btn-sm); border: 1px solid var(--ah-panel-line); background: var(--ah-panel); line-height: 1.5; }
  .err { color: var(--ah-chip-bad-text); }
</style>
