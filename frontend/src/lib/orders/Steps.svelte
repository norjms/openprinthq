<script>
  // The team's own steps between printing an order and shipping it: name, add, move, remove.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import Dialog from './Dialog.svelte';
  let { onclose, onsaved } = $props();
  const USUAL = ['Check the prints', 'Clean them up', 'Pack'], MOST = 8;
  let rows = $state(null), busy = $state(false);
  onMount(async () => { rows = await api.get('/api/order-steps').catch(() => []); });
  const move = (i, by) => { const [r] = rows.splice(i, 1); rows.splice(i + by, 0, r); };
  async function save() {
    busy = true;
    const steps = rows.filter((r) => r.name.trim()).map((r) => ({ id: r.id ?? null, name: r.name }));
    const r = await attempt(() => api.put('/api/order-steps', { steps }), steps.length ? 'Steps saved' : 'Orders have no steps now');
    busy = false;
    if (r) onsaved();
  }
</script>

<Dialog title="Steps before shipping" {onclose}>
  <p class="muted">What you do by hand once an order is printed. Every open order shows these steps, and who did each one.</p>
  {#if rows}
    <div class="flex flex-col gap-2" data-testid="steps-form">
      {#each rows as row, i (row)}
        <div class="flex gap-2 items-center">
          <input class="input flex-1" maxlength="60" aria-label="Step {i + 1}" bind:value={row.name} />
          <button class="btn sm" disabled={i === 0} onclick={() => move(i, -1)} aria-label="Move step {i + 1} up">Up</button>
          <button class="btn sm" disabled={i === rows.length - 1} onclick={() => move(i, 1)} aria-label="Move step {i + 1} down">Down</button>
          <button class="btn sm" onclick={() => rows.splice(i, 1)} aria-label="Remove step {i + 1}">Remove</button>
        </div>
      {:else}<p>No steps yet. An order can ship as soon as it is printed.</p>{/each}
      <div class="flex gap-2">
        <button class="btn sm" disabled={rows.length >= MOST} onclick={() => rows.push({ id: null, name: '' })}>Add a step</button>
        {#if !rows.length}<button class="btn sm" onclick={() => (rows = USUAL.map((name) => ({ id: null, name })))}>Use check, clean up, pack</button>{/if}
      </div>
    </div>
    <div class="flex gap-2 justify-end"><button class="btn" onclick={onclose}>Cancel</button><button class="btn primary" disabled={busy} onclick={save}>Save</button></div>
  {/if}
</Dialog>
