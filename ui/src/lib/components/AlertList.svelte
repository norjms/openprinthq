<script>
  // The newest open alerts under the bell, each with a label that fixes or closes it right there.
  import AlertStatus from './AlertStatus.svelte';
  /** @type {{ ask: (method: string, path: string, body?: any) => Promise<any>, perms?: string[], most?: number, onchange?: () => any, ongo?: () => void }} */
  let { ask, perms = [], most = 5, onchange = () => {}, ongo = () => {} } = $props();
  let rows = $state([]);
  async function load() { try { rows = (await ask('GET', `/api/alerts?state=open&limit=${most}`)).alerts || []; } catch { rows = []; } }
  $effect(() => { load(); });
</script>

{#each rows as a (a.id)}
  <div class="row"><AlertStatus {a} {ask} {perms} onchange={async () => { await load(); await onchange(); }} /><a href="/alerts/{a.id}" onclick={ongo}>{a.title}</a></div>
{/each}

<style>
  .row { display: flex; align-items: center; gap: 10px; padding: 6px 10px; width: min(340px, calc(100vw - 130px)); }
  .row > a { flex: 1; min-width: 0; color: var(--ah-text); text-decoration: none; overflow-wrap: anywhere; }
  .row > a:hover { text-decoration: underline; }
</style>
