<script>
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { loadNav } from '#lib/nav.svelte.js';
  let crafts = $state(null);
  onMount(async () => { try { crafts = await api.get('/api/crafts/v1'); } catch { crafts = null; } });
  async function toggle(c) {
    const enabled = crafts.crafts.filter((x) => !x.always_on && (x.id === c.id ? !x.enabled : x.enabled)).map((x) => x.id);
    crafts = await attempt(() => api.put('/api/crafts/v1', { enabled }), `${c.label} ${c.enabled ? 'off' : 'on'}`);
    loadNav();
  }
</script>

<Card id="crafts" title="Crafts" about="What this hub is for. Everyone's: a craft that is off is left out of the sidebar for everybody. Turning one on installs nothing; the OpenPrintHQ installer adds Laser Crafting's tools when you choose it there.">
  {#each crafts?.crafts || [] as c (c.id)}
    <div class="panel ah-kv" style="padding:12px 16px"><div><div style="font-weight:600">{c.label}</div><div class="ah-muted">{c.summary}</div></div>
      {#if c.always_on}<span class="ah-muted">Always on</span>
      {:else}<button class="toggle {c.enabled ? 'on' : ''}" role="switch" aria-checked={c.enabled} aria-label={c.label} disabled={!crafts.can_change} onclick={() => toggle(c)}></button>{/if}
    </div>
  {/each}
</Card>
