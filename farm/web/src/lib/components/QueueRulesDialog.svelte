<script>
  // How the farm picks the next job, and what it leaves on a printer and what clears a plate. All are the engine's settings.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';

  let { onclose = () => {} } = $props();
  const RULES = [
    ['require_plate_clear', 'Wait for a cleared plate', "After a print, the next job on that printer waits until someone marks the plate as cleared, or the printer clears it itself. Switched off, the next job starts right after the last one, on top of whatever is still on the plate."],
    ['queue_fewer_swaps', 'Fewer filament changes', 'Among jobs with the same priority, the one with the filaments of the last print goes first. A job never waits longer than a day because of this.'],
    ['queue_fewest_failures', 'Prefer printers that fail least', 'When several free printers can take a job, one with clearly more failed prints of that material in the last 180 days goes last. Prints somebody stopped are not counted. The job says when this changed its printer.'],
    ['keep_file_for_next_copy', 'Send several copies once', "Bambu Lab printers: the file stays on the printer while the next job there is another copy, so it isn't sent again. After the last copy it is deleted. Klipper printers do this by themselves."],
    ['prusa_screen_clears_plate', 'Prusa: closing the print on the screen clears the plate', "When someone closes the finished print on the printer's own screen, the plate counts as cleared and the next job may start. The Set ready button on the printer only reaches Prusa Connect."]
  ];
  let on = $state(null), err = $state(''), saving = $state('');
  const yes = (v) => String(v) === 'true';
  onMount(async () => {
    try { const s = await api.engineSettings(); on = Object.fromEntries(RULES.map(([k]) => [k, yes(s?.[k])])); }
    catch (e) { err = e.message || 'The settings could not be read. Try again.'; }
  });
  async function set(key, value) {
    saving = key; err = '';
    try { await api.updateEngineSettings({ [key]: value }); on[key] = value; }
    catch (e) { err = e.message || 'It could not be saved. Try again.'; on = { ...on }; }
    finally { saving = ''; }
  }
</script>

<ModalShell title="Queue settings" width="520px" {onclose}>
  {#if on}
    {#each RULES as [key, name, what] (key)}
      <label><input type="checkbox" checked={on[key]} disabled={!!saving} onchange={(e) => set(key, e.target.checked)} />
        <span><b>{name}</b><span class="what">{what}</span></span></label>
    {/each}
  {:else if !err}<p class="muted">One moment</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</ModalShell>

<style>
  label { display: flex; gap: 0.7rem; align-items: flex-start; padding: 0.6rem 0; cursor: pointer; }
  input { width: 16px; height: 16px; flex: none; margin-top: 0.2rem; }
  .what { display: block; font-size: 0.85rem; color: var(--ophq-text-2); }
  .err { color: var(--ophq-danger); font-size: 0.88rem; }
</style>
