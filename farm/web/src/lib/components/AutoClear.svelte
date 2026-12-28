<script>
  // Printer settings: the alerts this printer may clear by itself. A click counts at once, so it is as quick to turn
  // off as on. The engine says which alerts there are, and never offers one that could hurt a print or a person.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { alertTitle, clearedText, sortChoices, when } from '#lib/autoClear.js';

  let { printerId, onchange = () => {} } = $props();
  let info = $state(null), err = $state(''), missing = $state(false), busy = $state('');
  const list = $derived(sortChoices(info?.choices));
  const day = (d) => d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  onMount(async () => {
    try { info = await api.autoClear(printerId); } catch (e) { if (e.status === 404) missing = true; else err = e.message; }
  });
  async function set(c, on) {
    busy = c.code; err = '';
    try { info = await api.setAutoClear(printerId, { source: c.source, code: c.code, on }); onchange(); }
    catch (e) { err = e.message || 'That did not work. Try again.'; }
    finally { busy = ''; }
  }
</script>

{#snippet choice(c)}
  <label class="opt">
    <input type="checkbox" checked={c.on} disabled={busy === c.code} onchange={(e) => set(c, e.currentTarget.checked)} />
    <span>
      {alertTitle(c.message)}
      <span class="muted tiny block">{c.note}{#if c.seen}{' '}Seen {c.seen === 1 ? 'once' : `${c.seen} times`}{c.last_seen ? `, last on ${day(when(c.last_seen))}` : ''}.{/if}</span>
    </span>
  </label>
{/snippet}

{#if !missing}
<section data-testid="auto-clear">
  <h4>Alerts that clear by themselves</h4>
  {#if info && !info.choices.length}
    <p class="muted tiny">This printer sends no alerts that are safe to clear without somebody there.</p>
  {:else if info}
    <p class="muted tiny lead">When an alert you tick here pauses a print, OpenPrintHQ clears it and lets the print go on. It looks every
      {info.every_seconds} seconds during the first {info.window_minutes} minutes of a print, and stops after {info.max_tries} tries. If anything else is wrong, the print stays paused.{#if info.choices.some((c) => c.pauses === false)}{' '}An alert that doesn't stop the print is only taken off the list.{/if} A tick counts at once.</p>
    {#each list.first as c (c.code)}{@render choice(c)}{/each}
    {#if list.more.length}
      <details open={!list.first.length}><summary>{list.first.length ? 'More alerts' : 'Alerts to choose from'}</summary>{#each list.more as c (c.code)}{@render choice(c)}{/each}</details>
    {/if}
    <details><summary>Alerts that always wait for you</summary>
      <ul>{#each info.kept_out as k (k.what)}<li><b>{k.what}</b>: {k.why}.</li>{/each}</ul>
    </details>
    {#if info.recent.length}
      <details><summary>What was cleared</summary>
        <ul>{#each info.recent as e (e.id)}<li>{#if e.job}<b>{e.job}</b>:{' '}{/if}{clearedText(e, day, 'on')}</li>{/each}</ul>
      </details>
    {/if}
  {:else if !err}<p class="muted tiny">Loading</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</section>
{/if}

<style>
  h4 { margin: 0 0 0.7rem; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ophq-muted); }
  .opt { display: flex; align-items: flex-start; gap: 0.6rem; font-size: 0.92rem; color: var(--ophq-text); cursor: pointer; margin-bottom: 0.7rem; }
  .opt input { width: auto; margin-top: 0.2rem; accent-color: var(--ophq-primary); }
  .block { display: block; margin-top: 0.2rem; }
  .tiny { font-size: 0.78rem; line-height: 1.45; }
  .lead { margin: 0 0 0.8rem; }
  details { font-size: 0.88rem; margin-bottom: 0.5rem; }
  summary { cursor: pointer; color: var(--ophq-muted); margin-bottom: 0.5rem; }
  ul { margin: 0 0 0.4rem; padding-left: 1.1rem; font-size: 0.82rem; line-height: 1.5; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0; }
</style>
