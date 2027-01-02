<script>
  // A status label that opens a small menu right there: what is going on, and the steps that clear or fix it.
  // printerMenu.js makes the menu for a printer, alertMenu.js for an alert. With no menu it is a plain label. load
  // fetches the menu when it opens; children is what to show in place of the label; an item with href is a link;
  // onplain is what a label without a menu does when it is pressed.
  import Icon from './Icon.svelte';
  /** @type {{ label: string, tone?: 'neutral'|'ok'|'warn'|'bad'|'live', name?: string, href?: string, hrefLabel?: string,
   *  menu?: null | { title: string, lines: { title?: string, text?: string, code?: string }[],
   *  items: { label: string, tone?: string, href?: string, run?: () => any, ask?: { question: string, back?: string, choices: { label: string, tone?: string, run: () => any }[] } }[] },
   *  load?: null | (() => Promise<any>), children?: import('svelte').Snippet, onplain?: null | (() => void) }} */
  let { label, tone = 'neutral', name = '', menu: given = null, load = null, href = '', hrefLabel = 'Open the printer', children, onplain = null } = $props();
  const id = `ah-status-${Math.random().toString(36).slice(2, 10)}`;
  let button = $state(), box = $state();
  let loaded = $state(null);
  const menu = $derived(load ? loaded || { title: label, lines: [], items: [] } : given);
  let asking = $state(null), working = $state(''), failed = $state(''), open = $state(false);
  const chip = $derived(children ? 'ah-status-line' : `ah-chip${tone === 'neutral' ? '' : ` ah-chip--${tone}`}`);

  // In the browser's top layer, so no card cuts it off. Below the label, or above it where there is no room.
  function place() {
    if (!button || !box) return;
    const at = button.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, gap = 6, edge = 8;
    const left = at.left + at.right < innerWidth ? at.left : at.right - w;      // towards the middle of the page
    box.style.left = `${Math.max(edge, Math.min(left, innerWidth - w - edge))}px`;
    const below = at.bottom + gap;
    box.style.top = `${below + h + edge <= innerHeight ? below : Math.max(edge, at.top - gap - h)}px`;
    box.style.visibility = '';
  }
  // Its contents are there only while it is open, so a page's text is never the text of a closed menu.
  function opening(e) { if (e.newState === 'open') { asking = null; failed = ''; open = true; box.style.visibility = 'hidden'; fetchMenu(); } }   // shown once it has its place
  async function fetchMenu() {
    if (!load) return;
    loaded = null;
    try { loaded = await load(); } catch (e) { failed = e?.message || 'That did not work. Try again.'; }
  }
  function toggled(e) { if (e.newState === 'open') place(); else open = false; }
  // Longer text or another step can change its size while it is open; a page that scrolls under it closes it.
  $effect(() => {
    if (!open || !box) return;
    const size = new ResizeObserver(place); size.observe(box);
    const away = (e) => { if (!box.contains(e.target)) box.hidePopover(); };
    addEventListener('resize', place); addEventListener('scroll', away, true);
    return () => { size.disconnect(); removeEventListener('resize', place); removeEventListener('scroll', away, true); };
  });
  async function run(it) {
    if (working) return;
    working = it.label; failed = '';
    try { await it.run(); box?.hidePopover(); }
    catch (e) { failed = e?.message || 'That did not work. Try again.'; }
    finally { working = ''; }
  }
  const cls = (t) => `ah-btn ah-btn--sm ah-btn--${t === 'primary' ? 'primary' : t === 'danger' ? 'danger' : 'secondary'}`;
</script>

{#if menu}
  <button type="button" class="{chip}{children ? '' : ' ah-status'}" bind:this={button} popovertarget={id} aria-haspopup="dialog" aria-expanded={open}
    aria-label="{name ? `${name}: ` : ''}{label}">{#if children}{@render children()}{:else}{label}<Icon name="chevron-down" size={12} />{/if}</button>
  <div {id} popover="auto" class="ah-status-menu" role="dialog" aria-label="{name ? `${name}: ` : ''}{menu.title}" bind:this={box} onbeforetoggle={opening} ontoggle={toggled}>
    {#if !open}{''}{:else if asking}
      <b>{asking.question}</b>
      <div class="ah-status-menu__items">
        {#each asking.choices as c (c.label)}<button type="button" class={cls(c.tone)} disabled={!!working} onclick={() => run(c)}>{working === c.label ? 'One moment' : c.label}</button>{/each}
        <button type="button" class="ah-btn ah-btn--sm ah-btn--ghost" disabled={!!working} onclick={() => (asking = null)}>{asking.back || 'Back'}</button>
      </div>
    {:else}
      <b>{menu.title}</b>
      {#if load && !loaded && !failed}<div class="ah-status-menu__line">One moment</div>{/if}
      {#each menu.lines as l, i (i)}
        <div class="ah-status-menu__line">{#if l.title}<strong>{l.title}</strong>{/if}{#if l.text}<span>{l.text}</span>{/if}{#if l.code}<small>Code {l.code}</small>{/if}</div>
      {/each}
      {#if menu.items.length}
        <div class="ah-status-menu__items">
          {#each menu.items as it (it.label)}{#if it.href}<a class={cls(it.tone)} href={it.href}>{it.label}</a>{:else}<button type="button" class={cls(it.tone)} disabled={!!working} onclick={() => (it.ask ? (asking = it.ask) : run(it))}>{working === it.label ? 'One moment' : it.label}</button>{/if}{/each}
        </div>
      {/if}
      {#if href}<a {href}>{hrefLabel}</a>{/if}
    {/if}
    {#if open && failed}<div class="ah-status-menu__failed" role="alert">{failed}</div>{/if}
  </div>
{:else if onplain}
  <button type="button" class="{chip} ah-status" onclick={onplain}>{label}</button>
{:else if children}{@render children()}
{:else}
  <span class={chip}>{label}</span>
{/if}
