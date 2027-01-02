<script>
  // A craft's own page (docs/crafts.md): what it is, whether it is on, and for Laser Crafting whether the
  // OpenPrintHQ Laser app is installed at /apps/laser.
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api } from '#lib/api.js';
  import Page from '#lib/Page.svelte';
  import { Icon } from 'openprinthq-ui';
  import Machines from '#lib/Machines.svelte';
  import { nav } from '#lib/nav.svelte.js';
  const INFO = {
    laser: { id: 'laser', title: 'Laser Crafting', icon: 'laser',
      text: 'Convert laser projects between Bambu Suite (.lac), xTool Studio (.xcs, .xs), Falcon Design Space (.fds, crystal projects only) and SVG, so a model published for one maker’s laser opens in yours.' },
    sublimation: { id: 'sublimation', title: 'Sublimation', icon: 'shirt',
      text: 'The hub has no tools for sublimation printing yet.' },
    'graphic-art': { id: 'graphic_art', title: 'Graphic Art', icon: 'palette',
      text: 'For UV printers. The hub has no tools of its own for it yet; the OpenPrintHQ installer can add eufyMake Studio.' }
  };
  const info = $derived(INFO[page.params.craft]);
  let crafts = $state(null);
  let laserApp = $state(null);   // true installed, false not, null not known yet
  onMount(async () => {
    try { crafts = await api.get('/api/crafts/v1'); } catch {}
    if (page.params.craft !== 'laser') return;
    try {
      const r = await fetch('/apps/laser/healthz', { credentials: 'same-origin' });
      laserApp = r.ok && (await r.json()).app === 'openprinthq-laser';
    } catch { laserApp = false; }
  });
  // The desktop apps of this craft that the installer runs here (docs/apps.md), such as eufyMake Studio.
  const apps = $derived(nav.groups.find((g) => g.craft === info?.id)?.items.filter((i) => i.id.startsWith('app-')) || []);
  const offered = $derived(crafts?.crafts?.find((c) => c.id === info?.id));
  const on = $derived(offered?.enabled);
</script>

<Page title={info ? info.title : 'Crafts'} description={info ? 'An optional craft. Settings, Crafts chooses which ones this hub shows.' : ''}>
  <section class="ah-glass ah-card">
    {#if !info}
      <p>There is no craft called {page.params.craft}. <a href="/settings?tab=installation#crafts">See the crafts</a>.</p>
    {:else}
      <h2 class="ah-card-title" style="display:flex;align-items:center;gap:10px"><Icon name={info.icon} size={20} />{info.title}</h2>
      <p>{info.text}{#if info.id !== 'laser' && !apps.length} There is nothing to set up yet.{/if}</p>
      {#if info.id !== 'laser' && apps.length}
        <p class="flex flex-wrap gap-2 items-center">Already here: {#each apps as a (a.id)}<a class="btn" href={a.href}>Open {a.label}</a>{/each}</p>
      {/if}
      {#if crafts && !on}
        <p class="ah-muted">This craft is off, so the sidebar leaves it out. {#if offered}Turn it on in <a href="/settings?tab=installation#crafts">Settings, Crafts</a>.{/if}</p>
      {/if}
      {#if info.id === 'laser'}
        {#if laserApp === true}
          <p><a class="btn primary" href="/apps/laser/" data-sveltekit-reload>Convert files</a></p>
        {:else if laserApp === false}
          <p class="ah-muted">The laser tools are not installed on this hub. The owner adds them in the installer's settings: under Apps and crafts, What your shop makes, tick Laser Crafting and press Apply these crafts.</p>
        {/if}
      {/if}
    {/if}
  </section>
  {#if info?.id === 'laser'}<Machines />{/if}
</Page>
