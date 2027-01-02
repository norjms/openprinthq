<script>
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  let srcs = $state(null);
  let tvTok = $state('');
  let cr = $state({ email: '', password: '' });
  let cu = $state({ email: '', token: '' });
  async function load() { srcs = await api.get('/api/sources/status'); }
  onMount(() => { load().catch(() => {}); });
  async function tvSave() { await attempt(() => api.post('/api/sources/thingiverse/login', { token: tvTok }), 'Thingiverse connected'); tvTok = ''; load(); }
  async function crSave() { await attempt(() => api.post('/api/sources/creality/login', cr), 'Creality Cloud connected'); cr = { email: '', password: '' }; load(); }
  async function cuSave() { await attempt(() => api.post('/api/sources/cults3d/login', cu), 'Cults3D connected'); cu = { email: '', token: '' }; load(); }
  async function out(p) { if (confirm('Disconnect?')) { await api.del(`/api/sources/${p}/login`); load(); } }
</script>

<Card id="site-accounts" title="Model sites" about="For everyone in this hub: what the hub needs to read a model from a link.">
  <div class="panel" style="padding:12px 16px"><div class="ah-kv"><b>Printables, MakerWorld, Thangs and MyMiniFactory</b><span class="chip ok">No account needed</span></div><div class="ah-muted">These sites ask that only people read them, so the hub takes the link and the name. You download the files: the OpenPrintHQ add-on's <i>Send files</i> brings them, or drop them on the model's Files tab.</div></div>
  <div class="panel flex flex-col gap-2" style="padding:12px 16px">
    <div class="ah-kv"><b>Cults3D</b><span class="chip warn" title="Nobody has tried it with a real Cults3D account so far">Not tested yet</span>
      {#if srcs?.cults3d?.connected}<span class="chip ok">API key{srcs.cults3d.account ? ` (${srcs.cults3d.account})` : ''}</span><button class="btn sm danger" onclick={() => out('cults3d')}>Remove</button>{/if}</div>
    {#if !srcs?.cults3d?.connected}
      <p class="ah-muted">Cults3D refuses servers, so without a key the browser add-on reads the model page you have open. With your Cults3D nick and an API key from <a target="_blank" rel="noopener" href="https://cults3d.com/en/api/keys">cults3d.com/en/api/keys</a> a pasted link works here and on the phone too. Files always come from your browser.</p>
      <form class="flex flex-wrap gap-2" onsubmit={(e) => { e.preventDefault(); cuSave(); }}><input class="input" style="flex:1 1 9rem;width:auto" placeholder="Cults3D nick" aria-label="Cults3D nick" bind:value={cu.email} /><input class="input" style="flex:1 1 9rem;width:auto" placeholder="API key" aria-label="Cults3D API key" bind:value={cu.token} /><button class="btn primary" disabled={!cu.email || !cu.token}>Save</button></form>
    {/if}
  </div>
  <div class="panel flex flex-col gap-2" style="padding:12px 16px">
    <div class="ah-kv"><b>Thingiverse</b>
      {#if srcs?.thingiverse?.connected}<span class="chip ok">Connected</span><button class="btn sm danger" onclick={() => out('thingiverse')}>Remove</button>{/if}</div>
    {#if !srcs?.thingiverse?.connected}
      <p class="ah-muted">Thingiverse's API needs an App Token: create a free app at <a target="_blank" rel="noopener" href="https://www.thingiverse.com/apps/create">thingiverse.com/apps/create</a> (type Web App, any name, and this hub's address as the URL), then copy the App Token here.</p>
      <form class="flex gap-2" onsubmit={(e) => { e.preventDefault(); tvSave(); }}><input class="input" placeholder="App Token" aria-label="Thingiverse App Token" bind:value={tvTok} /><button class="btn primary" disabled={!tvTok}>Save</button></form>
    {/if}
  </div>
  <div class="panel flex flex-col gap-2" style="padding:12px 16px">
    <div class="ah-kv"><b>Creality Cloud</b>
      {#if srcs?.creality?.connected}<span class="chip ok">Connected{srcs.creality.name ? ` as ${srcs.creality.name}` : ''}</span><button class="btn sm danger" onclick={() => out('creality')}>Disconnect</button>{/if}</div>
    {#if !srcs?.creality?.connected}
      <p class="ah-muted">Needed only to download 3MF files. The password goes to Creality once; only the session token is stored.</p>
      <form class="flex flex-col gap-2" onsubmit={(e) => { e.preventDefault(); crSave(); }}>
        <input class="input" type="email" placeholder="Creality Cloud email" aria-label="Creality Cloud email" bind:value={cr.email} autocomplete="username" />
        <input class="input" type="password" placeholder="Password" aria-label="Creality Cloud password" bind:value={cr.password} autocomplete="current-password" />
        <button class="btn primary" style="align-self:flex-start" disabled={!cr.email || !cr.password}>Connect</button>
      </form>
    {/if}
  </div>
</Card>
