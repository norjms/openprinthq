<script>
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  let mw = $state(null);
  let srcs = $state(null);
  let bl = $state(null);
  const load = () => api.get('/api/makerworld/status').then((x) => (mw = x)).catch(() => {});
  onMount(() => {
    load();
    api.get('/api/sources/status').then((x) => (srcs = x)).catch(() => {});
    api.get('/api/import-blocklist').then((x) => (bl = x)).catch(() => {});
  });
  async function out() { if (confirm('Remove the saved MakerWorld sign-in from the hub?')) { await api.del('/api/makerworld/login'); load(); } }
  async function unblock(code) { bl = await attempt(() => api.post('/api/import-blocklist/remove', { code }), `${code} can be imported again`); }
  async function recheck() { await attempt(() => api.post('/api/actions/license-recheck'), 'Checking the license of every model from a site the hub may read; you get an email if any changed'); }
</script>

<Card id="license-watch" title="Licenses and imports">
  <div class="panel ah-kv" style="padding:12px 16px"><div><div style="font-weight:600">License watch</div><div class="ah-muted">Weekly check that imported designs (Thingiverse, Creality Cloud, Thangs and MyMiniFactory) still carry the license you recorded.</div>
    {#each Object.values(srcs || {}).filter((x) => x.license_unread) as x}<div class="ah-field-error">{x.label} could not be read last time, so {x.license_unread.models} model{x.license_unread.models === 1 ? ' was' : 's were'} not checked: {x.license_unread.why}</div>{/each}</div>
    <button class="btn sm" onclick={recheck}>Check now</button></div>
  <div class="panel" style="padding:12px 16px"><div style="font-weight:600">Printables and MakerWorld</div>
    <div class="ah-muted">Their terms ask that only people read these sites, so the hub never does and needs no account. Open a model there and use the browser add-on, or paste its link and drop your download on the model's Files tab.</div>
    {#if mw?.connected}
      <div class="ah-kv" style="margin-top:8px"><div class="ah-muted">A MakerWorld sign-in{mw.account ? ` (${mw.account})` : ''} from before is still saved. The hub doesn't use it anymore.</div>
        <button class="btn sm danger" onclick={out}>Remove</button></div>
    {/if}</div>
  {#if bl?.codes?.length}
    <div class="panel flex flex-col gap-2" style="padding:12px 16px">
      <div style="font-weight:600">Deleted models (not imported again)</div>
      <p class="ah-muted">The library scanner skips these. Remove one to let it import again on the next scan. Adding a model again by its link also clears it.</p>
      <div class="flex flex-wrap gap-2">{#each bl.codes as c (c)}<span class="chip">{c} <button class="muted hover:underline" style="background:none;border:0;cursor:pointer" onclick={() => unblock(c)}>Allow</button></span>{/each}</div>
    </div>
  {/if}
</Card>
