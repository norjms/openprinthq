<script>
  // Settings, This installation: the accounts that own a farm here, what each may use and store, and on a farm without a hub
  // the codes that let people in. Owners only: every /api/admin address asks the server for that.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let authorized = $state(false);
  let checked = $state(false);
  // One farm for one team (an OpenPrintHQ installation): people are invited in the hub, and a code made here would do
  // nothing.
  let team = $state(false);
  let invites = $state([]);
  let users = $state([]);
  let instances = $state([]);
  let featureCatalog = $state([]);
  let inviteEmail = $state('');
  let inviteNote = $state('');
  let busy = $state(false);
  let msg = $state('');
  let err = $state('');

  // Per-instance quota edits (MB), keyed by instance id. '' = unlimited.
  let quotaEdits = $state({});
  let quotaBusy = $state({});

  async function loadAll() {
    const [inv, us, inst, feat] = await Promise.all([
      team ? { invites: [] } : api.adminInvites().catch(() => ({ invites: [] })),
      api.adminUsers().catch(() => ({ users: [] })),
      api.adminInstances().catch(() => ({ instances: [] })),
      api.adminFeatures().catch(() => ({ features: [] }))
    ]);
    invites = inv.invites || [];
    users = us.users || [];
    instances = inst.instances || [];
    featureCatalog = feat.features || [];
    const q = {};
    for (const i of instances) q[i.id] = i.storage_quota_mb == null ? '' : String(i.storage_quota_mb);
    quotaEdits = q;
  }

  async function toggleFeature(inst, f) {
    const enabled = !(inst.features && inst.features[f.key]);
    try { await api.setInstanceFeature(inst.id, f.key, enabled); await loadAll(); }
    catch (e) { err = e.message || 'toggle failed'; }
  }

  async function saveQuota(inst) {
    err = ''; msg = '';
    const raw = (quotaEdits[inst.id] ?? '').toString().trim();
    let quotaMb = null;
    if (raw !== '') {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) { err = 'The limit is a whole number of MB, or empty for none.'; return; }
      quotaMb = n;
    }
    quotaBusy = { ...quotaBusy, [inst.id]: true };
    try {
      await api.setInstanceQuota(inst.id, quotaMb);
      msg = quotaMb == null ? `${inst.subdomain} has no storage limit.` : `${inst.subdomain} may keep ${quotaMb} MB.`;
      await loadAll();
    } catch (e) { err = e.message || 'The limit was not saved.'; }
    finally { quotaBusy = { ...quotaBusy, [inst.id]: false }; }
  }

  onMount(async () => {
    try {
      await api.adminSummary();
      team = !!(await api.me()).team;
      authorized = true;
      await loadAll();
    } catch { authorized = false; }
    finally { checked = true; }
  });

  async function mintInvite(e) {
    e.preventDefault();
    err = ''; msg = ''; busy = true;
    try {
      const inv = await api.createInvite({ email: inviteEmail.trim() || undefined, note: inviteNote.trim() || undefined });
      msg = 'Invite created: ' + inv.code;
      inviteEmail = ''; inviteNote = '';
      await loadAll();
      try { await navigator.clipboard.writeText(inv.code); msg += ' (copied)'; } catch {}
    } catch (e2) { err = e2?.message || 'Could not create invite.'; }
    finally { busy = false; }
  }

  async function revoke(code) {
    try { await api.revokeInvite(code); await loadAll(); } catch (e) { err = e?.message || 'Revoke failed.'; }
  }

  function fmt(ts) { return ts ? new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
</script>

{#if !checked}
  <p class="muted">Loading</p>
{:else if !authorized}
  <p class="ah-muted">Only an owner can see this.</p>
{:else}
  <section class="ah-glass ah-card" data-testid="farm-accounts">
    <h2 class="ah-card-title">Farm accounts</h2>
    <p class="ah-muted">Each owner of a farm on this installation, with a limit for the files it keeps. {#if team}Who else may use it is on the <a href="/people">People page</a>.{/if}</p>
  {#if msg}<p class="ok" role="status">{msg}</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  <!-- INVITES -->
  {#if !team}
  <div class="blk">
    <h3>Invite codes</h3>
    <p class="ah-muted">Single-use, valid for 2 days. Redeemed on the signup page.</p>
    <form onsubmit={mintInvite} class="row">
      <input bind:value={inviteEmail} placeholder="restrict to email (optional)" />
      <input bind:value={inviteNote} placeholder="note (optional)" />
      <button class="btn btn-primary" disabled={busy}>{busy ? 'Creating' : 'Create invite'}</button>
    </form>
    {#if invites.length}
      <div class="tblwrap"><table>
        <thead><tr><th>Code</th><th>Status</th><th>Email</th><th>Note</th><th>Expires</th><th>Used by</th><th></th></tr></thead>
        <tbody>
          {#each invites as i}
            <tr>
              <td class="mono">{i.code}</td>
              <td><span class="chip {i.status}">{i.status}</span></td>
              <td>{i.email || ''}</td>
              <td>{i.note || ''}</td>
              <td>{fmt(i.expires_at)}</td>
              <td>{i.used_by_email || ''}</td>
              <td>{#if i.status === 'active'}<button class="btn btn-ghost sm" onclick={() => revoke(i.code)}>Revoke</button>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table></div>
    {:else}<p class="ah-muted">No invite codes yet.</p>{/if}
  </div>
  {/if}

  <!-- INSTANCES -->
  <div class="blk">
    <h3>Farms</h3>
    {#if instances.length}
      <div class="tblwrap"><table>
        <thead><tr><th>Owner</th><th>Status</th><th>Printers</th><th>Online</th><th>Active</th><th>Features</th><th>Storage limit</th><th>Created</th></tr></thead>
        <tbody>
          {#each instances as i}
            <tr>
              <td>{i.user_email}</td>
              <td><span class="chip {i.status === 'running' ? 'active' : ''}">{i.status}</span></td>
              <td>{i.stats?.printersTotal ?? 0}</td>
              <td>{i.stats?.printersOnline ?? 0}</td>
              <td>{i.stats?.activeJobs ?? 0}</td>
              <td class="feats">
                {#each featureCatalog as f}
                  <button type="button" class="ftog" class:on={i.features && i.features[f.key]} onclick={() => toggleFeature(i, f)} title={f.desc}>
                    {f.name}{#if f.paid}<span class="paidtag">PAID</span>{/if} · {i.features && i.features[f.key] ? 'on' : 'off'}
                  </button>
                {/each}
              </td>
              <td class="quota">
                <input class="qin" type="number" min="0" step="1" placeholder="No limit"
                       bind:value={quotaEdits[i.id]} aria-label={`Storage limit in MB for ${i.subdomain}`} />
                <span class="qunit muted">MB</span>
                <button class="btn btn-ghost sm" onclick={() => saveQuota(i)} disabled={quotaBusy[i.id]}>{quotaBusy[i.id] ? '' : 'Save'}</button>
              </td>
              <td>{fmt(i.created_at)}</td>
            </tr>
          {/each}
        </tbody>
      </table></div>
      <p class="ah-muted qhint">Leave the storage limit empty for none.</p>
    {:else}<p class="ah-muted">No farm yet.</p>{/if}
  </div>

  <!-- USERS -->
  <div class="blk">
    <h3>People who have opened the farm</h3>
    {#if users.length}
      <div class="tblwrap"><table>
        <thead><tr><th>Email</th><th>Name</th><th>Farm</th><th>Status</th><th>Joined</th></tr></thead>
        <tbody>
          {#each users as u}
            <tr>
              <td>{u.email}</td>
              <td>{u.display_name || ''}</td>
              <td class="mono">{u.subdomain || ''}</td>
              <td>{u.instance_status || ''}</td>
              <td>{fmt(u.created_at)}</td>
            </tr>
          {/each}
        </tbody>
      </table></div>
    {:else}<p class="ah-muted">No people yet.</p>{/if}
  </div>
  </section>
{/if}

<style>
  .note { margin-top: 5.5px; }
  .feats { white-space: nowrap; }
  .ftog { font-size: calc(12px * var(--ophq-text-scale, 1)); padding: 3px 7.5px; border: 1px solid var(--ophq-border); border-radius: 999px; background: var(--ophq-surface); color: var(--ophq-text-2); cursor: pointer; }
  .ftog.on { border-color: var(--ophq-primary); color: var(--ophq-primary-text); background: var(--ophq-primary-dim); }
  .paidtag { font-size: calc(12px * var(--ophq-text-scale, 1)); font-weight: 700; color: var(--ophq-primary-text); margin: 0 3.5px; letter-spacing: 0.04em; }
  .quota { white-space: nowrap; }
  .qin { width: 96px; padding: 5px 7px; border-radius: var(--radius-sm); border: 1px solid var(--ophq-border); background: var(--ophq-bg-2); color: var(--ophq-text); font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .qunit { font-size: calc(12px * var(--ophq-text-scale, 1)); margin: 0 5.5px 0 5px; }
  .qhint { margin-top: 7px; }
  .blk h3 { margin: 5.5px 0 3px; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .row { display: flex; gap: 8.5px; flex-wrap: wrap; margin: 12.5px 0; }
  .row input { flex: 1; min-width: 180px; padding: 7.5px 10px; border-radius: var(--radius-sm); border: 1px solid var(--ophq-border); background: var(--ophq-bg-2); color: var(--ophq-text); }
  .tblwrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; margin-top: 11px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  td:last-child, th:last-child { white-space: nowrap; }
  th, td { text-align: left; padding: 7px 8.5px; border-bottom: 1px solid var(--ophq-border); }
  th { color: var(--ophq-muted); font-weight: 600; font-size: calc(12px * var(--ophq-text-scale, 1)); text-transform: uppercase; letter-spacing: 0.03em; }
  .chip.active { background: color-mix(in srgb, var(--ophq-ok, #16a34a) 18%, transparent); color: var(--ophq-ok, #16a34a); }
  .chip.expired, .chip.used { opacity: 0.7; }
  .btn.sm { padding: 4px 8.5px; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .ok { color: var(--ophq-ok, #16a34a); font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .small { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .ok { color: var(--ok, #3aa657); }
</style>
