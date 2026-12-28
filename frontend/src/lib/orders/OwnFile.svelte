<script>
  // The print file made for one buyer, for one line of an order.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import Dialog from './Dialog.svelte';

  let { order, line, onclose, onsaved = () => {} } = $props();
  let files = $state(null), q = $state(''), picked = $state(line.file_id), busy = $state(false);
  onMount(async () => { files = await api.get('/api/orders/print-files').catch(() => []); });
  const shown = $derived((files || []).filter((x) => x.name.toLowerCase().includes(q.toLowerCase())).slice(0, 60));
  async function save(id) {
    busy = true;
    const r = await attempt(() => api.put(`/api/orders/${order.id}/lines/${line.id}/file`, { file_id: id }), id ? 'This line prints that file' : 'This line prints the usual file');
    busy = false;
    if (r) onsaved();
  }
</script>

<Dialog title="A file made for this order" {onclose}>
  <p>#{order.number}: {line.qty} x {line.name}</p>
  {#each line.options as o}<div><span class="muted">{o.name}:</span> <b>{o.value}</b></div>{/each}
  <input class="input" placeholder="Search your sliced files" aria-label="Search your sliced files" bind:value={q} />
  <div class="overflow-auto" style="max-height:40vh">
    {#each shown as x (x.id)}<label class="flex items-center gap-2 py-1"><input type="radio" name="own-file" value={x.id} bind:group={picked} /> <span class="break-all">{x.name}</span></label>
    {:else}<p class="muted">{files ? 'No sliced file fits. Slice it and send it to Files first.' : 'Reading your files'}</p>{/each}
  </div>
  <div class="flex gap-2 justify-end">{#if line.file_id}<button class="btn" disabled={busy} onclick={() => save(null)}>Print the usual file</button>{/if}
    <button class="btn" onclick={onclose}>Cancel</button><button class="btn primary" disabled={busy || !picked} onclick={() => save(picked)}>Use this file</button></div>
</Dialog>
