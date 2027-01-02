<script>
  // The shop's own logo (docs/brand.md), the only one there is: the phone app draws it in place of the OpenPrintHQ wordmark,
  // and the farm's printed reports and license page in place of the name.
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  let logo = $state(null);
  onMount(async () => { try { logo = (await api.get('/api/brand/v1')).wordmark; } catch { logo = null; } });
  async function upload(e) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f, f.name);
    try {
      const r = await attempt(async () => {
        const res = await fetch('/api/brand/v1/wordmark', { method: 'PUT', body: fd, credentials: 'same-origin' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.detail || `${res.status}`);
        return body;
      }, 'Logo saved');
      logo = r.wordmark;
    } catch {}  // attempt already said what went wrong
  }
  async function remove() { if (confirm('Remove the logo? The phone app goes back to the OpenPrintHQ wordmark, and reports show your name.')) { try { await attempt(() => api.del('/api/brand/v1/wordmark'), 'Logo removed'); logo = null; } catch {} } }
</script>

<Card id="logo" title="Your shop's logo" about="One logo for the phone app, the print farm's reports and its license page. An SVG or PNG, wide rather than tall, at most 256 KB.">
  <div class="ah-kv" style="gap:16px;flex-wrap:wrap">
    <div class="panel" style="width:320px;max-width:100%;height:64px;flex:0 1 auto;display:grid;place-items:center;padding:8px">
      {#if logo}<img src={logo} alt="Your shop's logo" style="max-width:100%;max-height:48px" />{:else}<span class="ah-muted">No logo yet</span>{/if}
    </div>
    <label class="btn sm">Upload a logo<input type="file" accept="image/svg+xml,image/png" hidden onchange={upload} /></label>
    {#if logo}<button type="button" class="btn sm ghost" onclick={remove}>Remove</button>{/if}
  </div>
</Card>
