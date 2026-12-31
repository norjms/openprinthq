<script>
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api, ago } from '#lib/api.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  import { session } from '#lib/session.svelte.js';
  import { withDraft, takeDraft } from '#lib/draft.js';
  let keys = $state([]);
  let name = $state('');
  let created = $state('');
  async function load() { try { keys = (await api.get('/api/mobile/v1/keys')).keys; } catch { keys = []; } }
  onMount(() => { name = takeDraft('settings', session.me?.user?.user_id)?.key || ''; load(); });
  // The hub may ask for the password first: the name is here again afterwards.
  async function make() {
    let r;
    try { r = await withDraft('settings', session.me?.user?.user_id, { key: name }, () => attempt(() => api.post('/api/keys', { name: name || 'client' }))); } catch { return; }
    created = r.key; name = ''; load();
  }
  async function copy() { try { await navigator.clipboard.writeText(created); toast('Key copied'); } catch { toast('Select the key and copy it'); } }
  async function revoke(k) { if (confirm(`Revoke ${k.name}?`)) { await api.del(`/api/keys/${k.id}`); load(); } }
</script>

<Card id="api-keys" title="API keys">
  <p class="ah-muted" style="margin-top:-6px">For scripts, n8n and other programs that work with the hub: models, orders, the queue and the rest. Send <code>Authorization: Bearer ahk_...</code>. Docs: <a href="/api/docs" target="_blank">/api/docs</a>. Quick add: <code>POST /api/v1/ingest</code>. Phones, TVs and the browser add-on are on <a href="/devices">Devices</a>.</p>
  <form class="flex gap-2" onsubmit={(e) => { e.preventDefault(); make(); }}><input class="input" placeholder="Key name" aria-label="API key name" bind:value={name} /><button class="btn primary">Create key</button></form>
  {#if created}<div class="ah-banner ah-banner--live" style="flex-wrap:wrap;word-break:break-all"><b>Copy it now, it is shown once:</b> <button class="btn sm" onclick={copy}>Copy</button><code style="width:100%">{created}</code></div>{/if}
  <div class="scroll-x"><table class="grid"><thead><tr><th>Name</th><th>Key</th><th>Used</th><th></th></tr></thead><tbody>
    {#each keys as k (k.id)}<tr><td>{k.name}</td><td class="ah-muted ah-mono">ahk_{k.prefix}_...</td><td class="ah-muted">{k.last_used_at ? 'used ' + ago(k.last_used_at) : 'never used'}{k.expires_at ? (k.expired ? ', expired' : ', expires ' + new Date(k.expires_at).toLocaleDateString()) : ''}{k.instance !== 'any' ? ', ' + (k.instance === 'bound' ? 'tied to one device' : 'ties to first device') : ''}</td>
      <td>{#if k.revoked}<span class="chip">Revoked</span>{:else}<button class="btn sm danger" onclick={() => revoke(k)}>Revoke</button>{/if}</td></tr>
    {:else}<tr><td colspan="4" class="ah-muted">No keys yet.</td></tr>{/each}
  </tbody></table></div>
</Card>
