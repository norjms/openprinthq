<script>
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let rows = $state([]);
  let loading = $state(true);
  let error = $state(null);
  let busy = $state(false);

  // add/edit form
  let fVendor = $state('bambu');
  let fCode = $state('');
  let fName = $state('');
  let fLocked = $state(false);
  let formError = $state(null);

  const VENDORS = ['bambu', 'klipper', 'prusalink', 'octoprint', 'duet', 'flashforge', 'mks', 'snapmaker'];

  async function load() {
    loading = true; error = null;
    try { const r = await api.adminModelNames(); rows = r.model_names || []; }
    catch (e) { error = e.message || 'could not load printer names'; }
    finally { loading = false; }
  }
  onMount(load);

  async function save() {
    formError = null;
    if (!fCode.trim()) { formError = 'The model code is missing'; return; }
    if (!fName.trim()) { formError = 'The name is missing'; return; }
    busy = true;
    try {
      await api.saveModelName({ vendor: fVendor, code: fCode.trim(), friendly_name: fName.trim(), locked: fLocked });
      fCode = ''; fName = ''; fLocked = false;
      await load();
    } catch (e) { formError = e.message || 'could not save'; }
    finally { busy = false; }
  }
  async function toggleLock(r) {
    busy = true;
    try { await api.lockModelName(r.vendor, r.code, !r.locked); await load(); }
    catch (e) { error = e.message || 'could not change lock'; }
    finally { busy = false; }
  }
  async function edit(r) { fVendor = r.vendor; fCode = r.code; fName = r.friendly_name; fLocked = r.locked; }
  let confirmDel = $state(null);
  async function del(r) {
    busy = true;
    try { await api.deleteModelName(r.vendor, r.code); confirmDel = null; await load(); }
    catch (e) { error = e.message || 'could not delete'; }
    finally { busy = false; }
  }
  function fmt(v) { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString(); }
</script>

<div class="ah-glass ah-card">
  <h2 class="ah-card-title">Names of printer models</h2>
  <p class="ah-muted">A printer says its model as a code, such as Bambu Lab's <code>O1D</code> for an H2D. The farm learns the name the first time someone types it when adding a printer, and shows it everywhere after that. A locked name can't be changed that way.</p>

  <div class="addform">
    <select class="input v" bind:value={fVendor}>
      {#each VENDORS as v}<option value={v}>{v}</option>{/each}
    </select>
    <input class="input" placeholder="Model code, such as O1D" bind:value={fCode} />
    <input class="input" placeholder="Name, such as H2D" bind:value={fName} />
    <label class="lockchk"><input type="checkbox" bind:checked={fLocked} /> Lock</label>
    <button class="btn btn-primary btn-sm" onclick={save} disabled={busy}>{busy ? 'Saving' : 'Save name'}</button>
  </div>
  {#if formError}<p class="err" role="alert">{formError}</p>{/if}

  {#if loading}
    <p class="ah-muted">Loading</p>
  {:else if error}
    <p class="err">{error}</p>
  {:else if rows.length === 0}
    <p class="ah-muted">None yet. They appear here as printers are named.</p>
  {:else}
    <div class="wide"><table class="names">
      <thead><tr><th>Vendor</th><th>Code</th><th>Name</th><th>Status</th><th></th></tr></thead>
      <tbody>
        {#each rows as r (r.vendor + ':' + r.code)}
          <tr>
            <td class="mono muted">{r.vendor}</td>
            <td class="mono">{r.code}</td>
            <td>{r.friendly_name}</td>
            <td>{#if r.locked}<span class="lock" title="Adding a printer can't change it."><Icon name="lock" size={13} /> Locked</span>{:else}<span class="lock open" title="Adding a printer with another name changes it.">Not locked</span>{/if}</td>
            <td class="acts">
              <button class="btn btn-ghost btn-xs" onclick={() => toggleLock(r)} disabled={busy}>{r.locked ? 'Unlock' : 'Lock'}</button>
              <button class="btn btn-ghost btn-xs" onclick={() => edit(r)}>Edit</button>
              {#if confirmDel === r.vendor + ':' + r.code}
                <button class="btn btn-danger btn-xs" onclick={() => del(r)} disabled={busy}>Delete?</button>
                <button class="btn btn-ghost btn-xs" onclick={() => (confirmDel = null)} aria-label="Keep"><Icon name="x" size={14} /></button>
              {:else}
                <button class="btn btn-ghost btn-xs" onclick={() => (confirmDel = r.vendor + ':' + r.code)}>Delete</button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table></div>
  {/if}
</div>

<style>
  .addform { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; margin: 8.5px 0; }
  .addform .v { max-width: 112px; }
  .lockchk { display: inline-flex; align-items: center; gap: 4px; font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-text-2); }
  .wide { overflow-x: auto; }
  .names { width: 100%; border-collapse: collapse; margin-top: 8.5px; font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
  .names th { text-align: left; color: var(--ophq-muted); font-weight: 600; font-size: calc(12px * var(--ophq-text-scale, 1)); padding: 4px 7px; border-bottom: 1px solid var(--ophq-border); }
  .names td { padding: 5.5px 7px; border-bottom: 1px solid var(--ophq-border-soft); }
  .acts { display: flex; gap: 4px; justify-content: flex-end; }
  .lock { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ophq-success); border: 1px solid rgba(155,226,143,0.3); background: rgba(155,226,143,0.08); padding: 0.5px 5.5px; border-radius: 999px; }
  .lock.open { color: var(--ophq-muted); border-color: var(--ophq-border); background: transparent; }
  .err { color: var(--ophq-danger); font-size: calc(12.5px * var(--ophq-text-scale, 1)); }
</style>
