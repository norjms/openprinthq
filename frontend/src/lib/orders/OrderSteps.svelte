<script>
  // One order's steps, to tick off, and what is wrong with it.
  import { api, ago } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  import { can } from '#lib/session.svelte.js';
  let { order, onchange } = $props();
  let busy = $state(false), wrong = $state(null);
  const may = $derived(can('farm_queue'));
  const open = $derived(['processing', 'on-hold', 'pending'].includes(order.status));
  async function tick(s, done) {
    busy = true;
    await attempt(() => api.post(`/api/orders/${order.id}/steps/${s.id}`, { done }));
    busy = false;
    onchange();
  }
  async function problem(text) { if (await attempt(() => api.put(`/api/orders/${order.id}/problem`, { text }))) { wrong = null; onchange(); } }
</script>

<div class="flex flex-col gap-1 text-sm" data-testid="steps-{order.number}">
  {#each order.steps as s (s.id)}
    <label class="flex gap-2 items-center whitespace-nowrap" title={s.done ? `${s.by || 'Somebody'}, ${ago(s.at)}` : null}>
      <input type="checkbox" checked={s.done} disabled={!may || !open || busy} onchange={(e) => tick(s, e.currentTarget.checked)} />
      <span class={s.done ? 'muted' : ''}>{s.name}</span>
    </label>
  {/each}
  {#if order.problem}<span class="chip bad" style="white-space:normal">{order.problem}</span>{#if may}<button class="btn sm" style="align-self:start" onclick={() => problem(null)}>Solved</button>{/if}
  {:else if wrong !== null}
    <form class="flex gap-1" onsubmit={(e) => { e.preventDefault(); if (wrong.trim()) problem(wrong); }}>
      <!-- svelte-ignore a11y_autofocus -->
      <input class="input" style="width:11rem" maxlength="300" aria-label="What is wrong with order {order.number}" placeholder="What is wrong?" autofocus bind:value={wrong} />
      <button class="btn sm" disabled={!wrong.trim()}>Save</button>
    </form>
  {:else if may && open}<button class="btn sm" style="align-self:start" onclick={() => (wrong = '')}>Something is wrong</button>{/if}
</div>
