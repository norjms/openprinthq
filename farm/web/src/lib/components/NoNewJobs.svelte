<script>
  // Settings, Printing: the hours in which no job starts, for a quiet night.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { readTimes, quietSettings, browserZone } from '#lib/dayTimes.js';

  let t = $state(null);          // null: this engine has no such setting
  let busy = $state(false);
  let msg = $state(null);
  onMount(async () => { t = readTimes(await api.engineSettings().catch(() => null)); });

  async function save() {
    if (t.quiet.on && (!t.quiet.from || !t.quiet.to || t.quiet.from === t.quiet.to)) { msg = { kind: 'err', text: 'Give a start and an end that differ.' }; return; }
    busy = true; msg = null;
    try { await api.updateEngineSettings(quietSettings(t.quiet)); t.zone = browserZone(); msg = { kind: 'ok', text: 'Saved.' }; }
    catch (e) { msg = { kind: 'err', text: e.message || 'The hours were not saved.' }; }
    finally { busy = false; }
  }
</script>

{#if t}
  <section class="ah-glass ah-card" data-testid="no-new-jobs">
    <h2 class="ah-card-title">Hours without new jobs</h2>
    <p class="ah-muted">For a quiet night. A job that would still be printing in these hours waits until they are over. A print that already runs goes on.</p>
    <label class="opt"><input type="checkbox" bind:checked={t.quiet.on} /> <span>Start no jobs into these hours</span></label>
    <div class="row">
      <input class="input" type="time" bind:value={t.quiet.from} disabled={!t.quiet.on} aria-label="No new jobs from" /> <span class="ah-muted">to</span>
      <input class="input" type="time" bind:value={t.quiet.to} disabled={!t.quiet.on} aria-label="No new jobs until" />
      <span class="ah-muted">Time zone: {t.zone.replaceAll('_', ' ')}</span>
    </div>
    <div class="row"><button type="button" class="btn btn-primary btn-sm" onclick={save} disabled={busy}>{busy ? 'Saving' : 'Save'}</button>
      {#if msg}<span class={msg.kind} role="status">{msg.text}</span>{/if}</div>
  </section>
{/if}

<style>
  .opt { display: flex; align-items: center; gap: 8px; }
  .opt input { width: auto; accent-color: var(--ah-accent); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row .input { width: auto; }
  .ok { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
