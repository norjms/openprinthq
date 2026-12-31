<script>
  // Which materials count as the same when a job looks for its filament, and the pairs people chose on a job.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import FilamentTabs from '#lib/components/FilamentTabs.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';

  let set = $state(null), pairs = $state([]), error = $state(null), from = $state(''), to = $state(''), busy = $state(false), err = $state('');
  async function load() {
    error = null;
    try { [set, pairs] = await Promise.all([api.filamentMatchSettings(), api.filamentAliases().catch(() => [])]); }
    catch (e) { error = e.message || 'The farm did not answer.'; }
  }
  onMount(load);
  const own = $derived(Object.entries(set?.material_groups || {}).sort());
  const built = $derived(Object.entries(set?.default_material_groups || {}).filter(([a, b]) => a !== b && !(a in (set?.material_groups || {}))));
  const materials = $derived([...new Set(Object.values(set?.default_material_groups || {}))].sort());
  const clean = (v) => v.trim().replace(/\s+/g, ' ').toUpperCase();
  async function save(groups) {
    busy = true; err = '';
    try { set = await api.setFilamentMatchSettings({ material_groups: groups }); return true; } catch (e) { err = e.message || 'It could not be saved.'; return false; } finally { busy = false; }
  }
  async function add(e) {
    e.preventDefault();
    const a = clean(from), b = clean(to);
    if (!a || !b) return;
    if (a === b) { err = 'Those are the same name already.'; return; }
    if (await save({ ...set.material_groups, [a]: b })) from = to = '';
  }
  const drop = (a) => { const { [a]: _, ...rest } = set.material_groups; return save(rest); };
  async function forget(p) { busy = true; err = ''; try { await api.filamentAliasDelete(p.id); pairs = pairs.filter((x) => x.id !== p.id); } catch (e) { err = e.message || 'It could not be removed.'; } finally { busy = false; } }
</script>

<PageTitle page="Same material" />
<PageHead title="Same material">When a job asks for one material, a spool with the other name will do. The color still has to match as the queue is set.</PageHead>
<FilamentTabs at="same" />

{#if error}<EngineError {error} onretry={load} />
{:else if !set}<div class="card card-pad muted">Loading</div>
{:else}
  <section class="card card-pad">
    <h3>Your own</h3>
    <form class="add" data-needs="control" onsubmit={add}>
      <input class="input" bind:value={from} maxlength="50" placeholder="PLA Tough 2" aria-label="This material" /><span>counts as</span>
      <input class="input" bind:value={to} maxlength="50" list="same-mats" placeholder="PLA" aria-label="This one" /><datalist id="same-mats">{#each materials as m}<option value={m}></option>{/each}</datalist>
      <button class="btn btn-primary" disabled={busy || !from.trim() || !to.trim()}>Add</button>
    </form>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
    {#each own as [a, b] (a)}<div class="line"><span><b>{a}</b> counts as <b>{b}</b></span><button data-needs="control" class="btn btn-ghost btn-sm" onclick={() => drop(a)} disabled={busy}>Remove</button></div>
    {:else}<p class="muted">None yet.</p>{/each}
  </section>
  {#if pairs.length}
    <section class="card card-pad">
      <h3>Chosen on a job</h3>
      <p class="muted">Someone picked this filament for a job and let the farm remember it. That pair fits every time from then on.</p>
      {#each pairs as p (p.id)}<div class="line"><span><i style="background:{p.requested.color}"></i>{p.requested.type} may be <i style="background:{p.loaded.color}"></i>{p.loaded.type}{#if p.created_by}<small>{p.created_by}</small>{/if}</span><button data-needs="control" class="btn btn-ghost btn-sm" onclick={() => forget(p)} disabled={busy}>Forget</button></div>{/each}
    </section>
  {/if}
  {#if built.length}<details class="card card-pad"><summary>Built in ({built.length})</summary><p class="names">{#each built as [a, b]}<span>{a} as {b}</span>{/each}</p></details>{/if}
{/if}

<style>
  section h3 { margin: 0 0 0.7rem; font-size: 1rem; }
  .add { display: flex; flex-wrap: wrap; align-items: center; gap: 0.7rem; margin-bottom: 0.8rem; } .add .input { width: 200px; }
  .line { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.45rem 0; border-top: 1px solid var(--ah-row-line); font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .line i { display: inline-block; width: 13px; height: 13px; border-radius: 50%; border: 1px solid var(--ah-field-line); vertical-align: -2px; margin: 0 0.35rem; }
  small { color: var(--ah-text-2); margin-left: 0.7rem; } .err { color: var(--ophq-danger); }
  summary { cursor: pointer; } .names { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; font-size: calc(13px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
</style>
