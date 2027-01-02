<script>
  // The one Settings page: the hub's settings and the print farm's, in groups by what a person wants to do (lib/settings).
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { Icon } from 'openprinthq-ui';
  import Page from '#lib/Page.svelte';
  import { nav } from '#lib/nav.svelte.js';
  import { session, can } from '#lib/session.svelte.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { access, againFarm, loadAccess, loadRules, loadSettings } from '#lib/settings/store.svelte.js';
  import { GROUPS, SECTIONS, find, groupOf, mine, sectionOf } from '#lib/settings/sections.js';
  import FarmPart from '#lib/settings/FarmPart.svelte';

  const who = $derived({ can, change: access.change, installer: access.installer, farm: access.farm, twoFactor: !!session.me?.two_factor });
  const shown = $derived(mine(SECTIONS, who));
  const groups = $derived(GROUPS.filter((g) => shown.some((s) => s.group === g.id)));
  const asked = $derived(groupOf(page.url.searchParams.get('tab'), page.url.hash));
  // An address for a group this person has nothing in: say so, rather than open another one without a word.
  const group = $derived(groups.find((g) => g.id === asked) || null);
  const parts = $derived(shown.filter((s) => s.group === asked));
  const rest = $derived(access.ready && shown.length < SECTIONS.length && !(can('settings') && (access.farm?.owner || !nav.farm?.app)));

  let q = $state('');
  let box = $state();
  const found = $derived(q.trim() ? find(q, who) : []);

  function open(s) {
    q = '';
    if (s.out) location.href = s.href;
    else goto(s.href, { reset: false }).catch(() => { location.href = s.href; });
  }
  function keys(e) {
    if (e.key === 'Escape' && q) q = '';
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); box?.focus(); }
  }

  // The section an address names is brought into view and marked for a moment, also once the cards above it have loaded.
  let marked = $state('');
  $effect(() => {
    const id = sectionOf(page.url.hash.slice(1))?.id;
    if (!id || !access.ready || !parts.some((s) => s.id === id)) return;
    marked = id;
    let stopped = false;
    const stop = () => { stopped = true; };
    const show = () => !stopped && document.querySelector(`[data-part="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });
    tick().then(show);
    const later = [250, 700, 1500].map((ms) => setTimeout(show, ms));
    const over = setTimeout(() => (marked = ''), 3500);
    addEventListener('wheel', stop, { once: true, passive: true });
    addEventListener('touchmove', stop, { once: true, passive: true });
    return () => { stopped = true; later.forEach(clearTimeout); clearTimeout(over); removeEventListener('wheel', stop); removeEventListener('touchmove', stop); };
  });

  onMount(() => {
    attempt(loadSettings).catch(() => {});
    if (can('settings')) attempt(loadRules).catch(() => {});
  });
  // Where the farm is comes with the menu, which may answer after this page has opened.
  let looked = false;
  $effect(() => { if (nav.farm && !looked) { looked = true; loadAccess(); } });
</script>

<svelte:window onkeydown={keys} />

<Page title="Settings" description="Everything you can set, for you and for the whole hub." crumb={group?.name}>
  <div class="settings">
    <div class="rail">
      <div class="find">
        <Icon name="search" size={16} />
        <input class="input" type="search" placeholder="Find a setting" aria-label="Find a setting" bind:this={box} bind:value={q}
          onkeydown={(e) => { if (e.key === 'Enter' && found.length) open(found[0]); }} />
      </div>
      <nav class="ah-glass" aria-label="Settings">
        {#each groups as g (g.id)}<a class="ah-nav" href="/settings?tab={g.id}" aria-current={!q && g.id === asked ? 'page' : undefined} onclick={() => (q = '')}>{g.name}</a>{/each}
      </nav>
      <select class="input" aria-label="Settings group" value={group ? asked : ''} onchange={(e) => { q = ''; goto(`/settings?tab=${e.currentTarget.value}`, { reset: false }); }}>
        {#if !group}<option value="" disabled>Choose a group</option>{/if}
        {#each groups as g (g.id)}<option value={g.id}>{g.name}</option>{/each}
      </select>
    </div>

    <div class="body">
      {#if q.trim()}
        <section class="ah-glass ah-card" aria-label="Settings found" data-testid="found">
          {#each found.slice(0, 12) as s (s.id)}
            <a class="hit" href={s.href} onclick={(e) => { e.preventDefault(); open(s); }}><b>{s.title}</b><span class="ah-muted">{s.where}</span></a>
          {:else}<p class="ah-muted">No setting of yours has "{q.trim()}" in it. Try another word for it.</p>{/each}
        </section>
      {:else if group}
        <p class="ah-secondary about">{group.about}</p>
        <div class="parts">
          {#each parts as s (s.id)}
            <div class="part" class:wide={s.wide} class:marked={marked === s.id} data-part={s.id}>
              {#if s.farm}<FarmPart title={s.title} load={s.farm} />{:else}<s.part {...s.props || {}} />{/if}
            </div>
          {/each}
        </div>
      {:else if access.ready && !access.away}
        <section class="ah-glass ah-card" data-testid="not-yours"><h2 class="ah-card-title">{GROUPS.find((g) => g.id === asked)?.name}</h2>
          <p class="ah-secondary">These settings are changed by the hub's owner and admins. Ask one of them if something here should be different.</p></section>
      {:else if !access.away}<p class="ah-muted">One moment</p>{/if}

      {#if !q.trim() && access.away && can('view')}
        <div class="ah-banner" role="status" data-testid="farm-away"><span style="flex:1">The print farm's settings are not here right now: the farm did not answer.</span><button type="button" class="btn sm" onclick={againFarm}>Try again</button></div>
      {/if}
      {#if !q.trim() && access.elsewhere && ['printing', 'sensors', 'accounts', 'installation'].includes(asked)}
        <section class="ah-glass ah-card" data-testid="farm-elsewhere"><h2 class="ah-card-title">The print farm's own settings</h2>
          <p class="ah-muted">Your farm runs at an address of its own and keeps its settings there: power circuits, sensors, electricity, accounts and more.</p>
          <a class="btn sm" style="align-self:flex-start" href="{access.elsewhere}/app/settings">Open them</a></section>
      {/if}
      {#if rest && !q.trim()}<p class="ah-muted" data-testid="rest">You see the settings you may change. {can('settings') ? 'An owner keeps the others.' : "The hub's owner and admins keep the others."}</p>{/if}
    </div>
  </div>
</Page>

<style>
  .settings { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 18px; align-items: start; }
  .rail { position: sticky; top: 0; display: flex; flex-direction: column; gap: 10px; }
  .rail nav { padding: 8px; display: flex; flex-direction: column; gap: 2px; border-radius: var(--ah-radius-card); }
  .rail select { display: none; }
  .find { position: relative; }
  .find :global(svg) { position: absolute; left: 12px; top: 11px; color: var(--ah-text-3); pointer-events: none; }
  .find .input { padding-left: 36px; }
  /* Drawn inside: the page's scroll area would cut the ring off at its edge. */
  .find .input:focus-visible { outline-offset: -2px; }
  .body { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  .about { margin: 8px 0 0; }
  .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 14px; align-items: start; }
  .part { min-width: 0; border-radius: var(--ah-radius-card); scroll-margin-top: 8px; }
  .part.wide { grid-column: 1 / -1; }
  /* A card can have nothing to show: no old keys, or a print engine without that setting. */
  .part:not(:has(:global(.ah-card))) { display: none; }
  .part.marked { box-shadow: 0 0 0 2px var(--ah-accent); }
  .hit { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; padding: 8px 10px; border-radius: var(--ah-radius-btn-sm); color: var(--ah-text); text-decoration: none; }
  .hit:hover, .hit:focus-visible { background: var(--ah-segment); }
  @media (max-width: 1099px) {
    .settings { grid-template-columns: minmax(0, 1fr); }
    .rail { position: static; }
    .rail nav { display: none; }
    .rail select { display: block; }
  }
</style>
