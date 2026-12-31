<script>
  // Settings, Just for you: the pages this person keeps in their sidebar, in the hub and in the farm.
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import { loadNav } from './nav.svelte.js';

  const ALWAYS = ['farm', 'settings'];
  let groups = $state([]);
  let hidden = $state([]);
  let err = $state('');
  let busy = $state(false);
  const count = $derived(groups.flatMap((g) => g.items).filter((i) => hidden.includes(i.id)).length);

  onMount(async () => {
    try { const d = await api.get('/api/nav/v1?all=true'); groups = d.groups; hidden = d.hidden || []; } catch { /* the sidebar stays as it is */ }
  });
  async function save(next) {
    const before = hidden;
    hidden = next; err = ''; busy = true;
    try { await api.put('/api/me/prefs', { hidden_pages: next }); await loadNav(); }
    catch (e) { hidden = before; err = e.message || 'Your sidebar was not saved.'; }
    finally { busy = false; }
  }
  const flip = (id) => save(hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id]);
</script>

{#if groups.length}
  <section class="ah-glass ah-card" id="sidebar">
    <div class="ah-kv"><h2 class="ah-card-title">Your sidebar</h2>
      {#if count}<button type="button" class="btn sm" disabled={busy} onclick={() => save([])}>Show every page</button>{/if}</div>
    <p class="ah-muted" style="margin-top:-6px">Just for you. Take out the pages you don't use. They keep working, and a link to one still opens it.</p>
    <div class="cols">
      {#each groups as g (g.label)}
        <fieldset><legend>{g.label}</legend>
          {#each g.items as i (i.id)}
            <label><input type="checkbox" checked={!hidden.includes(i.id)} disabled={busy || ALWAYS.includes(i.id)} onchange={() => flip(i.id)} />{i.label}</label>
          {/each}</fieldset>
      {/each}
    </div>
    {#if err}<p style="color:var(--ah-chip-bad-text)" role="alert">{err}</p>{/if}
  </section>
{/if}

<style>
  .cols { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 14px 20px; }
  fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
  legend { font-weight: 600; padding: 0; margin-bottom: 4px; }
  label { display: flex; align-items: center; gap: 10px; min-height: 32px; cursor: pointer; }
  input { width: auto; accent-color: var(--ah-accent); }
</style>
