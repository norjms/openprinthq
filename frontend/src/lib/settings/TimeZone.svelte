<script>
  // One time zone for the hub: quiet hours and the nightly slicing go by it. Quiet hours can still have one of their own
  // from before; it is said here, and goes along when the hub's changes.
  import Card from './Card.svelte';
  import { kept, put, putRules } from './store.svelte.js';
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['UTC', 'America/Chicago', 'America/New_York', 'America/Denver', 'America/Los_Angeles', 'Europe/London']; } })();
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const zone = $derived(kept.s?.timezone || '');
  const quiet = $derived(kept.rules?.alert_rules?.timezone || '');
  const plain = (z) => z.replaceAll('_', ' ');
  let bad = $state('');
  async function save(z) {
    bad = zones.includes(z) || z === 'UTC' ? '' : 'Pick a time zone from the list.';
    if (bad) return;
    const apart = quiet && quiet !== zone;
    try { await put({ timezone: z }); if (!apart && quiet !== z) await putRules({ alert_rules: { timezone: z } }, null); } catch { /* said already */ }
  }
</script>

<Card id="time-zone" title="Time zone" about="For everyone. Quiet hours and overnight slicing go by it.">
  {#if kept.s}
    <div class="ah-field"><label for="tz">Time zone</label>
      <input id="tz" class="input" list="tzs" value={zone} placeholder="America/Chicago" onchange={(e) => save(e.currentTarget.value.trim().replaceAll(' ', '_'))} />
      <datalist id="tzs">{#each zones as z (z)}<option value={z}></option>{/each}</datalist></div>
    {#if bad}<p class="ah-field-error" role="alert">{bad}</p>{/if}
    {#if here && here !== zone}<button type="button" class="btn sm" style="align-self:flex-start" onclick={() => save(here)}>Use this computer's, {plain(here)}</button>{/if}
    {#if quiet && zone && quiet !== zone}
      <div class="ah-banner" style="flex-wrap:wrap" data-testid="quiet-zone"><span style="flex:1;min-width:200px">Quiet hours go by {plain(quiet)}.</span>
        <button type="button" class="btn sm" onclick={() => putRules({ alert_rules: { timezone: zone } })}>Use {plain(zone)} for them too</button></div>
    {/if}
  {/if}
</Card>
