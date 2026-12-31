<script>
  import Card from './Card.svelte';
  import Amount from './Amount.svelte';
  import { kept, putRules } from './store.svelte.js';
  const st = $derived(kept.rules);
</script>

<Card id="plate-checks" title="Plate checks and starts" about="For every printer.">
  {#if st}
    <label class="ah-kv" style="justify-content:flex-start;gap:10px;cursor:pointer"><input type="checkbox" style="width:auto;flex:none" checked={st.plate_checks} onchange={(e) => putRules({ plate_checks: e.currentTarget.checked })} />
      <span>Open a plate check when a print ends</span></label>
    <Amount before="Staggered start: at least" after="minutes between printers starting" max={60} step="0.5" value={st.stagger_minutes} onsave={(n) => putRules({ stagger_minutes: n })} />
    <p class="ah-muted">When several plates are passed together the hub sets the printers Ready one at a time, so they don't all heat up at once. Prints that start on their own count too. 0 turns it off.</p>
    <Amount before="Clearing a plate takes about" after="minutes" max={240} value={st.turnaround_minutes} onsave={(n) => putRules({ turnaround_minutes: n })} />
    <p class="ah-muted">The timeline on Farm overview counts with it.</p>
  {/if}
</Card>
