<script>
  // Where printers would be on a new hub: what is missing, and the way to the farm's own page that adds one. Adding a
  // printer is for owners; everyone else reads that an owner does it.
  import { Icon } from 'openprinthq-ui';
  import { farmPage } from '#lib/nav.svelte.js';
  import { session, NO_PRINTERS } from '#lib/session.svelte.js';
  const add = $derived(farmPage('/app/printers/add'));
  const owner = $derived(session.me?.team?.role === 'owner');
</script>

{#if session.me?.no_printers}
  <p class="ah-muted">{NO_PRINTERS}</p>
{:else if owner && add}
  <div class="flex flex-col items-center gap-2" style="padding:8px 0">
    <p class="ah-muted">No printers yet. Add your first one to see it here.</p>
    <a class="btn primary" href={add}><Icon name="plus" size={16} />Add a printer</a>
  </div>
{:else}
  <p class="ah-muted">The farm has no printers yet. An owner adds them on the farm's Printers page.</p>
{/if}
