<script>
  // Settings, This installation: where the farm's logs go, if anywhere. Two kinds: what the farm's printers and jobs do, and
  // what the farm's own server does (starting, routing, errors), which never holds anything about printers. Owners only.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  const KINDS = [
    ['farm', 'What the farm does', "Its printers, jobs and activity.", 'http://loki.mynetwork.lan:3100', () => api.logSettings().then((r) => r.log_url), (u) => api.saveLogSettings(u).then((r) => r.log_url)],
    ['server', "The farm's own server", 'Starting, routing and errors. Nothing about printers.', 'syslog://siem.mynetwork.lan:514', () => api.adminSettings().then((r) => r.server_log_url), (u) => api.saveAdminSettings({ server_log_url: u }).then((r) => r.server_log_url ?? u)]
  ];
  let to = $state({ farm: '', server: '' });
  let busy = $state('');
  let msg = $state({});
  onMount(() => { for (const [k, , , , read] of KINDS) read().then((u) => (to[k] = u || '')).catch((e) => (msg[k] = { kind: 'err', text: e.message || 'This setting could not be read.' })); });

  async function save(k, write) {
    busy = k; msg[k] = null;
    try { to[k] = (await write(to[k].trim())) || ''; msg[k] = { kind: 'ok', text: to[k] ? 'Saved. The logs go there from now on.' : 'Saved. The logs stay on this machine.' }; }
    catch (e) { msg[k] = { kind: 'err', text: e.message || 'This was not saved.' }; }
    finally { busy = ''; }
  }
</script>

<section class="ah-glass ah-card" data-testid="farm-logs">
  <h2 class="ah-card-title">Logs</h2>
  <p class="ah-muted">Send the farm's logs to your own Grafana Loki (<code>http://host:3100</code>) or syslog server (<code>syslog://host:514</code>). Left empty they stay on this machine, and nothing is sent anywhere.</p>
  {#each KINDS as [k, name, what, hint, , write] (k)}
    <form class="ah-field" onsubmit={(e) => { e.preventDefault(); save(k, write); }}>
      <label for="log-{k}">{name}</label>
      <div class="row"><input id="log-{k}" class="input" bind:value={to[k]} autocomplete="off" placeholder={hint} />
        <button class="btn btn-sm" disabled={busy === k}>{busy === k ? 'Saving' : 'Save'}</button></div>
      <span class="ah-field-help">{what}</span>
      {#if msg[k]}<span class={msg[k].kind} role="status">{msg[k].text}</span>{/if}
    </form>
  {/each}
</section>

<style>
  .row { display: flex; gap: 8px; align-items: center; }
  .row .input { flex: 1; min-width: 0; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
