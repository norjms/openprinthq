<script>
  // Help: the guides of docs/, built into this hub (lib/docs.js), to read and search without the internet.
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import Page from '#lib/Page.svelte';
  import { guides, findGuides, guideHtml, hasGuide } from '#lib/docs.js';

  // The public list of ideas and problems. Its forms are in .github/ISSUE_TEMPLATE.
  const board = 'https://github.com/norjms/openprinthq/issues';
  const wanted = `${board}?q=${encodeURIComponent('is:issue is:open sort:reactions-+1-desc')}`;

  let q = $state('');
  let reader = $state();
  const first = guides[0]?.items[0]?.id;
  const id = $derived(hasGuide(page.url.searchParams.get('guide')) ? page.url.searchParams.get('guide') : first);
  const html = $derived(guideHtml(id));
  const found = $derived(findGuides(q));
  $effect(() => {
    void html;
    const to = page.url.hash.slice(1);
    tick().then(() => {
      const el = to && document.getElementById(decodeURIComponent(to));
      if (el) el.scrollIntoView();
      else if (reader) reader.scrollTop = 0;
    });
  });
  // The search box: Enter opens the first guide found.
  function open(e) {
    e.preventDefault();
    const hit = found[0]?.items[0];
    if (hit) goto(`/help?guide=${hit.id}`, { keepFocus: true });
  }
</script>

<Page title="Help" description="How OpenPrintHQ works, for the version you run. It opens without the internet too." />

<div class="help">
  <aside class="panel list">
    <form onsubmit={open}><input class="input" type="search" bind:value={q} placeholder="Search the guides" aria-label="Search the guides" /></form>
    <nav aria-label="Guides">
      {#each found as g (g.label)}
        <div class="ah-group-label">{g.label}</div>
        {#each g.items as i (i.id)}
          <a class="ah-nav" href="/help?guide={i.id}" aria-current={i.id === id ? 'page' : undefined}>
            <span class="t">{i.title}{#if i.line}<span class="hit">{i.line}</span>{/if}</span></a>
        {/each}
      {:else}<p class="muted">No guide has that word. Try another one.</p>{/each}
    </nav>
    <div class="ask" data-testid="ask">
      <b>Something missing or broken?</b>
      <div class="row">
        <a class="btn btn-sm" href="{board}/new?template=idea.yml" target="_blank" rel="noopener">Suggest an idea</a>
        <a class="btn btn-sm" href="{board}/new?template=problem.yml" target="_blank" rel="noopener">Report a problem</a>
      </div>
      <a class="underline" href={wanted} target="_blank" rel="noopener">See and vote on what others asked for</a>
      <span class="muted">This opens OpenPrintHQ's page on GitHub. It needs a GitHub account, and everyone can read it: leave out addresses, keys and customers' names.</span>
      <span><a class="underline" href="https://openprinthq.com/support" target="_blank" rel="noopener">Ask by email</a> · <a class="underline" href="https://openprinthq.com/privacy" target="_blank" rel="noopener">Privacy policy</a></span>
    </div>
  </aside>
  <article class="panel doc" bind:this={reader} data-testid="guide">{@html html}</article>
</div>

<style>
  .help { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; flex: 1 1 0; min-height: 0; }
  .list { padding: 14px; display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .list nav { overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 2px; scrollbar-width: thin; }
  .list nav > * { flex: none; }
  .list nav { flex: 1 1 0; }
  .ask { border-top: 1px solid var(--ah-panel-line); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; font-size: calc(13px * var(--ophq-text-scale, 1)); line-height: 1.4; }
  .ask .row { display: flex; flex-wrap: wrap; gap: 8px; }
  .t { display: flex; flex-direction: column; min-width: 0; }
  .hit { font-size: calc(12px * var(--ophq-text-scale, 1)); color: var(--ah-text-3); line-height: 1.35; }
  .list a[aria-current] .hit { color: inherit; }
  .doc { padding: 26px 34px 40px; overflow-y: auto; min-height: 0; line-height: 1.6; font-size: calc(15px * var(--ophq-text-scale, 1)); scrollbar-width: thin; }
  .doc :global(> *) { max-width: 860px; }
  .doc :global(h1) { font: 600 26px/1.25 var(--ah-font-display); margin: 0 0 14px; }
  .doc :global(h2) { font: 600 19px/1.3 var(--ah-font-display); margin: 30px 0 8px; }
  .doc :global(h3) { font-weight: 600; font-size: calc(16px * var(--ophq-text-scale, 1)); margin: 22px 0 6px; }
  .doc :global(p), .doc :global(ul), .doc :global(ol), .doc :global(pre), .doc :global(.scroll-x) { margin: 0 0 14px; }
  .doc :global(ul) { list-style: disc; padding-left: 22px; }
  .doc :global(ol) { list-style: decimal; padding-left: 22px; }
  .doc :global(li) { margin: 4px 0; }
  .doc :global(img) { display: block; max-width: 100%; height: auto; border-radius: 10px; border: 1px solid var(--ah-segment); }
  .doc :global(code) { font: 13px var(--ah-font-mono, ui-monospace, monospace); background: var(--ah-segment); padding: 1px 5px; border-radius: 5px; overflow-wrap: anywhere; }
  .doc :global(pre) { background: var(--ah-segment); border-radius: 10px; padding: 12px 14px; overflow-x: auto; }
  .doc :global(pre code) { background: none; padding: 0; overflow-wrap: normal; }
  .doc :global(td), .doc :global(th) { vertical-align: top; text-align: left; }
  @media (max-width: 900px) {
    .help { grid-template-columns: minmax(0, 1fr); flex: none; }
    .list nav { flex: none; max-height: 34vh; }
    .doc { padding: 18px 16px 28px; overflow-y: visible; }
  }
</style>
