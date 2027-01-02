<script>
  // Integration keys (control-plane /api/api-keys): one key per app that drives this farm, such as
  // the OpenPrintHQ hub, n8n or a script. A key works on the whole engine API through the farm, limited by its
  // scope; account settings never take one. The secret is shown once, at creation.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { can } from '#lib/rights.js';

  const SCOPES = [
    { key: 'read', label: 'Read', help: 'See printers, the queue, files, spools and history. Changes nothing.' },
    { key: 'submit', label: 'Submit', help: 'Read, plus upload files and add or reprint jobs. What the Download Capture add-on needs.' },
    { key: 'control', label: 'Control', help: 'Submit, plus printer commands, queue changes and settings. What the hub needs.' },
    { key: 'feed', label: 'Status feed', help: 'Only printer status, loaded spools, totals and camera stills. For a status display or the public demo.' }
  ];

  let keys = $state([]);
  let label = $state('OpenPrintHQ hub');
  // A key can do no more than its person, so only the scopes that would work are offered.
  const offered = $derived(SCOPES.filter((s) => s.key === 'read' || s.key === 'feed' || $can[s.key === 'submit' ? 'queue' : 'control']));
  let picked = $state('control');
  const scope = $derived(offered.some((s) => s.key === picked) ? picked : offered.at(-1).key === 'feed' ? offered.at(-2).key : 'read');
  let expiresInDays = $state(0);
  let busy = $state(false);
  let err = $state(null);
  let fresh = $state(null);   // the one-time secret, cleared on Done
  let copied = $state(false);
  let confirmRevoke = $state(null);

  async function load() {
    try { keys = await api.integrationKeys(); err = null; }
    catch (e) { err = e.message; }
  }
  onMount(load);

  async function mint() {
    if (!label.trim()) { err = 'Name the key after the app that will use it.'; return; }
    busy = true; err = null;
    try {
      fresh = await api.createIntegrationKey({ label: label.trim(), scope, expiresInDays: Number(expiresInDays) || 0 });
      copied = false;
      await load();
    } catch (e) { err = e.message; }
    finally { busy = false; }
  }

  async function revoke(id) {
    busy = true; err = null;
    try { await api.revokeIntegrationKey(id); confirmRevoke = null; await load(); }
    catch (e) { err = e.message; }
    finally { busy = false; }
  }

  async function copyKey() {
    try { await navigator.clipboard.writeText(fresh.token); copied = true; }
    catch { copied = false; }
  }

  const fmt = (d) => (d ? new Date(d).toLocaleDateString() : 'never');
  // Keys that were not made here are listed as well, with what they are for.
  const OTHERS = { extension: 'Browser extension', slicer: 'OrcaSlicer', vault: 'Model library' };
  const scopeLabel = (s) => SCOPES.find((x) => x.key === s)?.label || OTHERS[s] || s;
</script>

<div class="ah-glass ah-card">
  <h2 class="ah-card-title">Farm keys</h2>
  <p class="ah-muted">
    For apps that work with the print farm directly, such as n8n or your own scripts. The app sends the key as
    <code>Authorization: Bearer ophqk_</code> and can use OpenPrintHQ's API as far as the key's scope allows.
    Sign-in, people, keys and backups always need you, never a key.
  </p>

  {#if fresh}
    <div class="fresh">
      <p class="strong">Copy this now. It is not shown again.</p>
      <div class="tokrow">
        <input class="input mono tok" readonly value={fresh.token} aria-label="New farm key" />
        <button class="btn btn-ghost btn-sm" onclick={copyKey}>{copied ? 'Copied' : 'Copy'}</button>
        <button class="btn btn-ghost btn-sm" onclick={() => (fresh = null)}>Done</button>
      </div>
      <p class="ah-muted">{fresh.label}, {scopeLabel(fresh.scope)}{fresh.expiresAt ? `, until ${fmt(fresh.expiresAt)}` : ', no expiry'}.
        The installer connects the hub for you. To do it by hand: in the hub, Admin, Connections, Farm.</p>
    </div>
  {/if}

  <div class="mintrow">
    <input class="input" bind:value={label} placeholder="Which app is this for" maxlength="80" aria-label="Key name" />
    <select class="input sel" bind:value={expiresInDays} aria-label="Expiry">
      <option value={0}>No expiry</option>
      <option value={30}>Expires in 30 days</option>
      <option value={90}>Expires in 90 days</option>
      <option value={365}>Expires in a year</option>
    </select>
  </div>
  <div class="scopes" role="radiogroup" aria-label="Scope">
    {#each offered as s}
      <label class="scope" class:on={scope === s.key}>
        <input type="radio" name="ik-scope" value={s.key} checked={scope === s.key} onchange={() => (picked = s.key)} />
        <span><span class="strong">{s.label}</span>{" "}<span class="muted tiny">{s.help}</span></span>
      </label>
    {/each}
  </div>
  <button class="btn btn-sm make" onclick={mint} disabled={busy}>Create key</button>

  {#if keys.length}
    <div class="tablewrap">
      <table class="keys">
        <thead>
          <tr><th>Name</th><th>Scope</th><th>Key</th><th>Created</th><th>Last used</th><th>Expires</th><th></th></tr>
        </thead>
        <tbody>
          {#each keys as k (k.id)}
            <tr>
              <td>{k.label || 'API key'}</td>
              <td>{scopeLabel(k.scope)}</td>
              <td class="mono">{k.prefix}</td>
              <td>{fmt(k.createdAt)}</td>
              <td>{fmt(k.lastUsedAt)}</td>
              <td>{fmt(k.expiresAt)}</td>
              <td class="act">
                {#if confirmRevoke === k.id}
                  <button class="btn btn-sm danger" onclick={() => revoke(k.id)} disabled={busy}>Revoke now</button>
                  <button class="btn btn-ghost btn-sm" onclick={() => (confirmRevoke = null)}>Keep</button>
                {:else}
                  <button class="btn btn-ghost btn-sm" onclick={() => (confirmRevoke = k.id)} disabled={busy}>Revoke</button>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="ah-muted">Revoking a key stops the app that uses it straight away.</p>
  {:else}
    <p class="ah-muted">No farm keys yet.</p>
  {/if}

  {#if err}<p class="err">{err}</p>{/if}
</div>

<style>
  .make { align-self: flex-start; }
  .mintrow { display: flex; gap: 8.5px; align-items: center; margin: 12.5px 0 8.5px; flex-wrap: wrap; }
  .mintrow .input { flex: 1 1 196px; }
  .sel { flex: 0 0 168px; }
  .scopes { display: grid; gap: 5.5px; margin: 0 0 11px; }
  .scope { display: flex; gap: 8.5px; align-items: flex-start; padding: 7.5px 10px; border: 1px solid var(--ophq-border-soft); border-radius: 8px; cursor: pointer; }
  .scope.on { border-color: var(--ophq-primary); }
  .scope input { margin-top: 3px; }
  .fresh { border: 1px solid var(--ophq-primary); border-radius: 8px; padding: 11px; margin: 12.5px 0; }
  .fresh .strong { margin: 0 0 7px; }
  .strong { font-weight: 600; }
  .tokrow { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; }
  .tok { flex: 1 1 224px; }
  .tablewrap { overflow-x: auto; margin-top: 12.5px; }
  .keys { width: 100%; border-collapse: collapse; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .keys th { text-align: left; color: var(--ophq-faint); font-weight: 600; padding: 5.5px 8.5px 5.5px 0; white-space: nowrap; }
  .keys td { padding: 6.5px 8.5px 6.5px 0; border-top: 1px solid var(--ophq-border-soft); }
  .act { white-space: nowrap; text-align: right; }
  .danger { background: var(--ophq-err); border-color: var(--ophq-err); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .tiny { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .err { color: var(--ophq-err); }
</style>
