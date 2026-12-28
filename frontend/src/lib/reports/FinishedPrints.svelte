<script>
  // Reports > Finished prints: grams per filament on each, and words (tags) on them with what they add up to.
  import { api, fmtMoney } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { can } from '#lib/session.svelte.js';
  let { data, days, reload } = $props();
  let q = $state('');
  let tag = $state('');
  let picked = $state([]);
  let word = $state('');
  const g = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} kg` : `${v < 10 ? Number(v).toFixed(1) : Math.round(v)} g`);
  const STATES = { completed: ['Done', 'ok'], failed: ['Failed', 'bad'], cancelled: ['Canceled', 'warn'] };
  let shown = $derived(data.prints.filter((p) => (!tag || p.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
    && `${p.name} ${p.model || ''} ${p.printer || ''} ${p.tags.join(' ')} ${p.orders.join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  let edit = $derived(can('farm_queue'));
  let all = $derived(shown.length > 0 && shown.every((p) => picked.includes(p.id)));
  const toggle = (id) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  async function change(ids, body) {
    await attempt(() => api.post('/api/farm/jobs/tags', { jobs: ids, ...body }));
    await reload();
  }
  async function put(e) {
    e.preventDefault();
    if (!word.trim() || !picked.length) return;
    await change(picked, { add: [word] });
    word = ''; picked = [];
  }
</script>

{#if data.tags.length}
  <div class="panel p-4 scroll-x mb-4" data-testid="tag-report">
    <div class="flex items-center mb-3"><h2 class="font-semibold mr-auto">By tag, last {days} days</h2><a class="btn sm" href={`/api/reports/tags.csv?days=${days}`}>CSV</a></div>
    <table class="grid">
      <thead><tr><th>Tag</th><th class="text-right">Prints</th><th class="text-right">Done</th><th class="text-right">Filament</th><th class="text-right">Print hours</th><th class="text-right">Cost</th></tr></thead>
      <tbody>
        {#each data.tags as t (t.tag)}
          <tr><td><button type="button" class="chip" aria-pressed={tag === t.tag} onclick={() => (tag = tag === t.tag ? '' : t.tag)}>{t.tag}</button></td>
            <td class="text-right">{t.jobs}</td><td class="text-right">{t.ok}</td><td class="text-right">{g(t.g)}</td><td class="text-right">{t.hours}</td><td class="text-right">{fmtMoney(t.cost)}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<div class="panel p-4 scroll-x" data-testid="finished-prints">
  <div class="flex flex-wrap items-center gap-3 mb-3">
    <input class="input" style="max-width: 16rem" placeholder="Search prints" aria-label="Search prints" bind:value={q} />
    {#if tag}<button type="button" class="btn sm" onclick={() => (tag = '')}>Tag: {tag}, show all</button>{/if}
    {#if picked.length}
      <form class="flex items-center gap-2" onsubmit={put}>
        <span class="text-sm">{picked.length} picked</span>
        <input class="input" style="max-width: 11rem" list="job-tags" placeholder="Tag" aria-label="Tag for the picked prints" maxlength="40" bind:value={word} />
        <datalist id="job-tags">{#each data.tags as t}<option value={t.tag}></option>{/each}</datalist>
        <button class="btn sm primary" disabled={!word.trim()}>Add tag</button>
      </form>
    {/if}
    <a class="btn sm ml-auto" href={`/api/reports/prints.csv?days=${days}`}>CSV</a>
  </div>
  <table class="grid">
    <thead><tr>{#if edit}<th style="width: 2rem"><input type="checkbox" aria-label="Pick all" checked={all} onchange={() => (picked = all ? [] : shown.map((p) => p.id))} /></th>{/if}
      <th>Print</th><th>Printer</th><th>Filaments</th><th class="text-right">Total</th><th class="text-right">Hours</th><th class="text-right">Cost</th><th>Tags</th></tr></thead>
    <tbody>
      {#each shown as p (p.id)}
        <tr>
          {#if edit}<td><input type="checkbox" aria-label={`Pick ${p.name}`} checked={picked.includes(p.id)} onchange={() => toggle(p.id)} /></td>{/if}
          <td class="text-sm">{#if p.model_id}<a class="hover:underline" href={`/models/${p.model_id}`}>{p.model || p.name}</a>{:else}{p.name}{/if}
            <span class="chip {STATES[p.status][1]}">{STATES[p.status][0]}</span>
            <div class="text-xs muted">{new Date(p.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{p.orders.length ? `, order ${p.orders.join(', ')}` : ''}</div></td>
          <td class="text-sm">{p.printer || ''}</td>
          <td class="text-sm">{#each p.filaments as f}<div style="white-space: nowrap"><span class="swatch" style="background: {f.color ? '#' + f.color : 'transparent'}"></span> {f.name || f.type || 'Filament'} <b>{g(f.g)}</b></div>{/each}</td>
          <td class="text-right" title={p.measured ? 'Measured' : "The slicer's estimate"}>{g(p.g)}</td><td class="text-right">{p.hours}</td><td class="text-right">{fmtMoney(p.cost)}</td>
          <td>{#each p.tags as t}<span class="chip">{t}{#if edit}<button type="button" aria-label={`Take the tag ${t} off`} style="margin-left: 4px" onclick={() => change([p.id], { remove: [t] })}>&times;</button>{/if}</span> {/each}</td>
        </tr>
      {:else}<tr><td colspan="8" class="muted text-center py-6">{data.prints.length ? 'Nothing matches.' : 'No finished prints in this period.'}</td></tr>{/each}
    </tbody>
  </table>
  {#if data.more}<p class="text-xs muted mt-2">Showing the newest {data.prints.length}; the CSV has them all.</p>{/if}
  <p class="text-xs muted mt-2">Pick prints to put a tag on them, such as a customer, an event or a test. A failed or canceled print counts the share it got through.</p>
</div>
