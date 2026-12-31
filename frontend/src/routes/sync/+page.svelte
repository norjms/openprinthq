<script>
  import Page from '#lib/Page.svelte';
  import { onMount } from 'svelte';
  import { api, ago } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { jobName } from '#lib/jobNames.js';
  import { jobReason } from '#lib/jobReason.js';
  import { session } from '#lib/session.svelte.js';
  import { Icon } from 'openprinthq-ui';
  let jobs = $state([]);
  let state = $state('');
  let open = $state(null);
  async function load() { jobs = await api.get('/api/jobs' + (state ? `?state=${state}` : '')); }
  onMount(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); });
  async function run(name, force = false) { await attempt(() => api.post(`/api/actions/${name}${force ? '?force=true' : ''}`), 'Queued'); load(); }
  async function retry(j) { await attempt(() => api.post(`/api/jobs/${j.id}/retry`), 'Retrying'); load(); }
  const has = $derived({ ...session.me?.links, ...session.me?.folders });
  // Only what this hub has: [action, label, what it needs].
  const RUN = $derived([['scan-library', 'Scan the designer library folder', has.deltaprints], ['scan-inbox', 'Scan the inbox folder', has.inbox],
    ['refresh-parts', 'Refresh InvenTree', has.inventree], ['refresh-spools', 'Refresh spools', true],
    ['sync-stock', 'Push stock to WooCommerce', has.woo], ['poll-orders', 'Pull WooCommerce orders', has.woo],
    ['manyfold-rescan', 'Rescan the model library', true], ['manyfold-link', 'Link Manyfold models', has.manyfold],
    ['setup', 'Set up connected apps (order notices from your stores, farm webhook, starter categories)', true]].filter((r) => r[2]));
</script>

<Page title="Sync health" description="Every push, import and sync is a job. Failures retry automatically with backoff; you can retry them here.">
{#snippet actions()}
  <div class="ah-seg" role="group" aria-label="Which jobs">
    {#each [['', 'Recent'], ['failed', 'Failed'], ['queued', 'Queued'], ['running', 'Running'], ['done', 'Done']] as [v, l]}<button type="button" aria-pressed={state === v} onclick={() => { state = v; load(); }}>{l}</button>{/each}
  </div>
{/snippet}
{#snippet widgets()}
  <section class="ah-glass ah-card">
    <div class="flex items-center gap-[10px]"><div class="ah-icon-tile"><Icon name="sync" /></div><div style="flex:1"><h3 class="ah-widget-title">Run now</h3><div class="ah-muted">Each one queues a job</div></div></div>
    <div class="flex flex-col gap-2">
      {#each RUN as [k, l]}<button class="btn sm" style="justify-content:flex-start;white-space:normal;text-align:left;height:auto" onclick={() => run(k)}>{l}</button>{/each}
      {#if has.deltaprints}<button class="btn sm" style="justify-content:flex-start" onclick={() => run('scan-library', true)} title="Import every folder again, changed or not">Import the designer library again</button>{/if}
    </div>
  </section>
{/snippet}
<section class="ah-glass ah-card ah-scroll" style="flex:1">
  <div class="scroll-x"><table class="grid">
    <thead><tr><th>#</th><th>Job</th><th>Ref</th><th>State</th><th>Tries</th><th>When</th><th>By</th><th></th></tr></thead>
    <tbody>
      {#each jobs as j (j.id)}
        <tr class="cursor-pointer" onclick={() => (open = open === j.id ? null : j.id)}>
          <td class="muted text-xs">{j.id}</td><td class="font-medium" title={j.kind}>{jobName(j.kind)}</td><td class="text-xs muted">{j.ref}</td>
          <td><span class="chip {j.state === 'failed' ? 'bad' : j.state === 'done' ? 'ok' : j.state === 'running' ? 'warn' : ''}">{j.state}</span></td>
          <td>{j.attempts}</td><td class="text-xs muted">{ago(j.finished_at || j.created_at)}</td><td class="text-xs muted">{j.created_by || ''}</td>
          <td>{#if j.state === 'failed'}<button class="btn sm" onclick={(e) => { e.stopPropagation(); retry(j); }}>Retry</button>{/if}</td>
        </tr>
        {#if open === j.id}
          {@const why = jobReason(j)}
          <tr><td colspan="8">
            {#if why.text}<p style="margin:0">{why.text}</p>{/if}
            {#if why.detail}<details open={!why.text}><summary class="text-xs muted">Details</summary><pre class="text-xs whitespace-pre-wrap max-h-80 overflow-auto">{why.detail}</pre></details>{/if}
          </td></tr>
        {/if}
      {/each}
    </tbody>
  </table></div>
</section>
</Page>
