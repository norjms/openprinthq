<script>
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api, ago } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  let conns = $state([]);
  const origin = typeof location !== 'undefined' ? location.origin : '';
  async function load() { try { conns = await api.get('/api/oauth/connections'); } catch { conns = []; } }
  onMount(load);
  async function disconnect(c) { if (confirm(`Disconnect ${c.app}? It will need to sign in again.`)) { await attempt(() => api.del(`/api/oauth/connections/${c.grant}`), 'Disconnected'); load(); } }
</script>

<Card id="claude" title="Claude connector">
  <p class="ah-muted" style="margin-top:-6px">Add <code>{origin}/mcp</code> as a custom connector in Claude (Settings &gt; Connectors). You sign in with your hub login and approve it; Claude can then find models, slice them for your printers and pick production files. Claude calls the hub from the internet, so this works only for a hub that can be reached from there.</p>
  <div class="scroll-x"><table class="grid"><thead><tr><th>App</th><th>Who</th><th>Connected</th><th></th></tr></thead><tbody>
    {#each conns as c (c.grant)}<tr><td>{c.app}</td><td class="ah-muted">{c.user}, {c.scopes.join(', ')}</td><td class="ah-muted">{ago(c.connected_at)}{c.last_used_at ? ', used ' + ago(c.last_used_at) : ''}</td>
      <td><button class="btn sm danger" onclick={() => disconnect(c)}>Disconnect</button></td></tr>
    {:else}<tr><td colspan="4" class="ah-muted">No apps connected.</td></tr>{/each}
  </tbody></table></div>
</Card>
