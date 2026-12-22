<script>
  // Checkboxes for team permissions. "view" is always on. Permissions the editor doesn't hold are shown but locked.
  // The print farm's stand apart, as the three steps they are: watch (which comes with view), queue and control.
  let { catalog, value = $bindable([]), allowed = [], disabled = false } = $props();
  const FARM = [['farm_queue', 'Queue'], ['farm_control', 'Control']];
  const farm = $derived(FARM.filter(([k]) => k in catalog));
  const rest = $derived(Object.entries(catalog).filter(([k]) => !farm.some(([f]) => f === k)));
  function toggle(k, on) {
    const set = new Set(value);
    on ? set.add(k) : set.delete(k);
    set.add('view');
    value = Object.keys(catalog).filter((x) => set.has(x));
  }
</script>

{#snippet perm(k, label, name = '')}
  {@const locked = disabled || k === 'view' || !allowed.includes(k)}
  <label class="flex items-start gap-2 text-sm {locked && !disabled ? 'opacity-60' : ''}" title={k !== 'view' && !allowed.includes(k) ? "You don't have this permission, so you can't give it" : ''}>
    <input type="checkbox" class="mt-0.5" checked={value.includes(k) || k === 'view'} disabled={locked} onchange={(e) => toggle(k, e.currentTarget.checked)} />
    <span>{#if name}<b>{name}:</b>{' '}{/if}{label}</span>
  </label>
{/snippet}

<div class="grid gap-1.5 sm:grid-cols-2">
  {#each rest as [k, label] (k)}{@render perm(k, label)}{/each}
</div>
{#if farm.length}
  <fieldset class="flex flex-col gap-1.5" style="border:0;padding:0;margin:4px 0 0" data-testid="farm-perms">
    <legend class="text-sm font-semibold mb-1">Print farm</legend>
    {@render perm('view', 'See the printers, cameras, queue, files and history. Everyone on the team can.', 'Watch')}
    {#each farm as [k, name] (k)}{@render perm(k, catalog[k], name)}{/each}
  </fieldset>
{/if}
