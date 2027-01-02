<script>
  import Card from './Card.svelte';
  import Amount from './Amount.svelte';
  import { kept, putRules } from './store.svelte.js';
  const st = $derived(kept.rules);
</script>

<Card id="print-warnings" title="Warnings during a print" about="When a warning comes. Where it goes is under Alerts.">
  {#if st}
    <Amount before="Say a loaded spool is low at" after="g" max={5000} step={10} value={st.filament_low_g} onsave={(n) => putRules({ filament_low_g: n })} />
    <p class="ah-muted">Not while a sealed roll of it is on the shelf.</p>
    {#if st.filament_low_quiet?.length}
      <div class="ah-field" data-testid="low-quiet"><span class="font-medium">Rolls dismissed for good</span>
        {#each st.filament_low_quiet as s (s.spool)}
          <div class="flex items-center gap-3"><span class="mr-auto">{s.what} (S{s.spool})</span>
            <button class="ah-btn ah-btn--sm ah-btn--secondary" aria-label="Alert again for {s.what} (S{s.spool})" onclick={() => putRules({ filament_low_again: s.spool })}>Alert again</button></div>
        {/each}</div>
    {/if}
    {#if st.door_materials}
      <Amount before="Say a printer's door is open after" after="minutes" max={240} value={st.door_minutes} onsave={(n) => putRules({ door_minutes: n })} />
      <div class="ah-field"><label for="door-filaments">Filaments that need the door shut</label>
        <input id="door-filaments" class="input" type="text" value={st.door_materials.join(', ')}
          onchange={(e) => putRules({ door_materials: e.currentTarget.value.split(',').map((m) => m.trim()).filter(Boolean) })} />
        <span class="ah-field-help">Only printers with a sensor in the door say that it is open. PLA, PETG and TPU print fine with an open door. 0 minutes turns the warning off.</span></div>
    {/if}
  {/if}
</Card>
