<script>
  // When the photo at the end of a print is taken, for every printer.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';

  const WHEN = [
    ['best', 'With the finished print in view', 'The toolhead is parked and the plate is up.'],
    ['last_layer', 'At the last layer', 'The last picture taken while it still printed.'],
    ['after', 'Some seconds after the end', 'The plate is where the printer left it, for a printer that brings it to the front.']
  ];
  let when = $state(null);       // null: this engine has no such setting
  let secs = $state(10);
  let msg = $state(null);
  onMount(async () => {
    const s = await api.engineSettings().catch(() => null);
    if (s?.finish_photo_moment) { when = s.finish_photo_moment; secs = Number(s.finish_photo_delay_seconds ?? 10); }
  });
  async function save(body) {
    msg = null;
    try { await api.updateEngineSettings(body); msg = { ok: true, text: 'Saved. It counts from the next print that ends.' }; }
    catch (e) { msg = { ok: false, text: e?.message || 'Could not save.' }; }
  }
  function delay() { secs = Math.min(60, Math.max(0, Math.round(Number(secs) || 0))); save({ finish_photo_delay_seconds: secs }); }
</script>

{#if when}
  <div class="ah-glass ah-card" data-testid="finish-photo">
    <h2 class="ah-card-title">Photo at the end of a print</h2>
    <p class="ah-muted">The picture in the notification, and with the print. For a printer of another make than Bambu Lab it is taken as the print ends, or some seconds after.</p>
    {#each WHEN as [k, l, more] (k)}
      <label class="opt"><input type="radio" name="finish-photo" value={k} checked={when === k} onchange={() => { when = k; save({ finish_photo_moment: k }); }} />
        <span>{l}<span class="muted more">{more}</span></span></label>
    {/each}
    {#if when === 'after'}
      <label class="secs" for="fp-secs">Seconds after the end <input id="fp-secs" class="input" type="number" min="0" max="60" bind:value={secs} onchange={delay} /></label>
    {/if}
    {#if msg}<p class={msg.ok ? 'ok-msg' : 'err'} role="status">{msg.text}</p>{/if}
  </div>
{/if}

<style>
  .opt { display: flex; align-items: flex-start; gap: 10px; margin-top: 10px; cursor: pointer; }
  .opt input { width: auto; margin-top: 4px; accent-color: var(--ah-accent); }
  .more { display: block; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .secs { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
  .secs input { width: 90px; }
  .ok-msg { color: var(--ah-chip-ok-text); }
  .err { color: var(--ah-chip-bad-text); }
</style>
