<script>
  // Keys of the print engine itself, made here before Integration keys. Nothing outside the installation can reach the
  // engine, so no new ones are made: whoever still has some can switch them off or revoke them.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import Icon from '#lib/components/AppIcon.svelte';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  let keys = $state([]);
  let confirmDel = $state(null);
  let err = $state('');

  async function load() {
    try {
      const k = await api.apiKeys();
      keys = Array.isArray(k) ? k : (k?.keys || k?.items || []);
    } catch { keys = []; }
  }
  onMount(load);

  async function change(fn) {
    err = '';
    try { await fn(); confirmDel = null; } catch (e) { err = e.message || 'The farm did not answer. Try again.'; }
    await load();
  }
  function fmt(v) { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); }
</script>

{#if keys.length}
  <div class="ah-glass ah-card akeys">
    <h2 class="ah-card-title">Old engine keys</h2>
    <p class="ah-muted">These were made for the print engine itself, which no other program can reach. Use a farm key, above, for scripts and other programs, and revoke these.</p>
    <div class="klist">
      {#each keys as k (k.id)}
        <div class="krow" class:off={!k.enabled}>
          <div>
            <div class="kname">{k.name} <code class="mono kp">{k.key_prefix}</code>{#if !k.enabled}<span class="chip">disabled</span>{/if}</div>
            <div class="kmeta muted">Created {fmt(k.created_at)}, {k.last_used ? `last used ${fmt(k.last_used)}` : 'never used'}</div>
          </div>
          <div class="kacts">
            <button class="btn btn-ghost btn-xs" onclick={() => change(() => api.updateApiKey(k.id, { enabled: !k.enabled }))}>{k.enabled ? 'Disable' : 'Enable'}</button>
            {#if confirmDel === k.id}
              <button class="btn btn-danger btn-xs" onclick={() => change(() => api.deleteApiKey(k.id))}>Revoke {k.name}</button><button class="btn btn-ghost btn-xs" onclick={() => (confirmDel = null)} aria-label="Cancel"><Icon name="x" size={14} /></button>
            {:else}
              <button class="btn btn-ghost btn-xs" onclick={() => (confirmDel = k.id)}>Revoke</button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
    {#if err}<p class="err">{err}</p>{/if}
  </div>
{/if}

<style>
  code { font-family: var(--font-mono); font-size: calc(12px * var(--ophq-text-scale, 1)); background: var(--ophq-bg-2); padding: 0.5px 4px; border-radius: 4px; }
  .klist { display: flex; flex-direction: column; gap: 7px; margin-top: 12.5px; }
  .krow { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8.5px 11px; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-surface); }
  .krow.off { opacity: 0.6; }
  .kname { font-weight: 600; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
  .kp { font-weight: 400; color: var(--ophq-text-2); }
  .kmeta { font-size: calc(12px * var(--ophq-text-scale, 1)); margin-top: 2px; }
  .kacts { display: flex; gap: 5px; flex: none; }
  .chip { font-size: calc(12px * var(--ophq-text-scale, 1)); padding: 0.5px 5.5px; border: 1px solid var(--ophq-border); border-radius: 999px; color: var(--ophq-muted); }
  .err { color: var(--ophq-danger); }
</style>
