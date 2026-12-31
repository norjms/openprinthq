<script>
  import Card from './Card.svelte';
  import Switches from './Switches.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { kept, put } from './store.svelte.js';
  const s = $derived(kept.s);
  async function matchAll() { await attempt(() => api.post('/api/filaments/match-all'), 'Matching every model in the background'); }
</script>

<Card id="slicing" title="Slicing" about="For everyone in this hub.">
  {#if s}
    <Switches bare items={[['slice_paused', 'Pause slicing', 'Queued slices wait until you turn this off.', 'pause slicing']]} />
    <div class="panel ah-field" style="padding:12px 16px"><label for="fb">Filament brand</label>
      <select id="fb" class="input" value={s.filament_brand} onchange={(e) => put({ filament_brand: e.currentTarget.value || null })}><option value={null}>Keep the requested filaments</option><option value="Bambu Lab">Bambu Lab</option></select>
      <span class="ah-field-help">Replace each model's requested filament with this brand's closest color (same finish when it has one). The designer's request is kept on the model.</span>
      {#if s.filament_brand}<button class="btn sm" style="align-self:flex-start" onclick={matchAll}>Match the whole library now</button>{/if}</div>
    <div class="panel ah-field" style="padding:12px 16px"><label for="sa">Slice new models automatically</label>
      <select id="sa" class="input" value={s.slice_auto_new} onchange={(e) => put({ slice_auto_new: e.currentTarget.value })}>
        <option value="off">Off</option><option value="default">For the default printer</option><option value="all">For every active printer</option>
      </select>
      <span class="ah-field-help">When a model is imported, slice it right away. The result still waits for review.</span></div>
    <Switches bare items={[['slice_nightly', 'Re-slice out-of-date slices overnight', 'After a slicer upgrade or a printer change, slices that changed are redone at night.', 'nightly re-slice']]} />
    {#if s.slice_nightly}
      <div class="ah-field" style="padding-left:16px"><label for="nh">Starts at (hour)</label>
        <input id="nh" class="input" style="width:7rem" type="number" min="0" max="23" value={s.slice_night_hour} onchange={(e) => put({ slice_night_hour: Number(e.currentTarget.value) })} />
        <span class="ah-field-help">In the hub's time zone{s.timezone ? `, ${s.timezone.replaceAll('_', ' ')}` : ''}. <a href="/settings?tab=installation#time-zone">Change the time zone</a></span></div>
    {/if}
    <Switches bare items={[
      ['slice_auto_approve_clean', 'Approve slices that finish without problems', 'Skip review for any slice with no problems (missing tools or materials, failed prints). Slices with problems still wait for you.', 'auto approve clean slices'],
      ['slice_auto_approve', 'Approve re-slices that barely changed', `Skip review when an approved slice is redone and print time and grams stay within ${s.slice_auto_approve_pct}%.`, 'auto approve']]} />
    {#if s.slice_auto_approve}<div class="ah-field" style="padding-left:16px"><label for="tol">Tolerance %</label><input id="tol" class="input" style="width:7rem" type="number" min="0" max="50" value={s.slice_auto_approve_pct} onchange={(e) => put({ slice_auto_approve_pct: Number(e.currentTarget.value) })} /></div>{/if}
  {/if}
</Card>
