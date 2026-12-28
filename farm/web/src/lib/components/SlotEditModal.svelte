<script>
  // Tell the printer what's actually in an AMS slot: whose filament it is, which one,
  // its color and temperature window. This is the pencil on each slot.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  //
  // The engine's configure route wants a full set of fields at once
  // (tray_info_idx, type, sub-brand, colour, nozzle temp min/max), so this
  // always sends a complete slot definition rather than a patch.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PresetSelect from '#lib/components/PresetSelect.svelte';
  import { PLAIN, makers, shortTitle, ofMaker, currentOf, firstOf } from '#lib/slotPicker.js';

  let {
    printerId, amsId, trayId, slotLabel = 'Slot',
    current = null,          // { tray_type, tray_color, nozzle_temp_min, nozzle_temp_max, tray_info_idx, tray_sub_brands }
    onclose = () => {}, onsaved = () => {}
  } = $props();

  let list = $state([]);
  let loading = $state(true);
  let plain = $state(false);        // the farm's list could not be had
  let vendor = $state('');
  let title = $state('');

  let form = $state({
    tray_info_idx: current?.tray_info_idx || '',
    tray_type: current?.tray_type || 'PLA',
    tray_sub_brands: current?.tray_sub_brands || '',
    // Engine wants RRGGBBAA without '#'. Keep a plain #RRGGBB for <input type=color>.
    color: '#' + String(current?.tray_color || 'FFFFFF').replace(/^#/, '').slice(0, 6).padEnd(6, 'F'),
    nozzle_temp_min: Number(current?.nozzle_temp_min) || 190,
    nozzle_temp_max: Number(current?.nozzle_temp_max) || 240
  });

  let saving = $state(false);
  let clearing = $state(false);
  let confirmClear = $state(false);
  let err = $state(null);

  onMount(async () => {
    try { list = (await api.slotFilaments(printerId)).filaments || []; } catch { list = []; }
    if (!list.length) { list = PLAIN; plain = true; }
    loading = false;
    const now = currentOf(list, current);
    if (now) { vendor = now.vendor; title = now.title; form.tray_sub_brands ||= now.title; }
    // An empty slot starts on a plain filament, so its temperature window isn't left at a guess.
    else if (!form.tray_info_idx) pickMaker('Generic');
  });

  function pickMaker(v) {
    vendor = v;
    pickFilament(firstOf(list, v, form.tray_type)?.title);
  }
  function pickFilament(t) {
    const f = ofMaker(list, vendor).find((x) => x.title === t);
    if (!f) return;
    title = f.title;
    form = {
      ...form,
      tray_info_idx: f.id,
      tray_type: f.type,
      tray_sub_brands: f.title,
      nozzle_temp_min: f.low || form.nozzle_temp_min,
      nozzle_temp_max: f.high || form.nozzle_temp_max
    };
  }
  const makerOptions = $derived(makers(list).map((v) => ({ value: v, label: v })));
  const filamentOptions = $derived(ofMaker(list, vendor).map((f) => ({ value: f.title, label: shortTitle(f), sub: shortTitle(f).includes(f.type) ? undefined : f.type })));

  const tempsSane = $derived(
    form.nozzle_temp_min > 0 && form.nozzle_temp_max > form.nozzle_temp_min && form.nozzle_temp_max <= 350
  );

  async function save() {
    saving = true; err = null;
    try {
      await api.configureSlot(printerId, amsId, trayId, {
        tray_info_idx: form.tray_info_idx,
        tray_type: form.tray_type,
        tray_sub_brands: form.tray_sub_brands || form.tray_type,
        tray_color: form.color.replace(/^#/, '').toUpperCase() + 'FF',
        nozzle_temp_min: form.nozzle_temp_min,
        nozzle_temp_max: form.nozzle_temp_max
      });
      onsaved();
      onclose();
    } catch (e) {
      err = e?.message || 'The printer refused the slot settings.';
    } finally { saving = false; }
  }

  async function clearSlot() {
    clearing = true; err = null;
    try {
      await api.resetSlot(printerId, amsId, trayId);
      onsaved();
      onclose();
    } catch (e) {
      err = e?.message || 'Could not clear the slot.';
      clearing = false; confirmClear = false;
    }
  }
</script>

<ModalShell title="Edit {slotLabel}" subtitle="What's loaded in this slot" width="470px"
            busy={saving || clearing} {onclose}>
  <div class="two">
    <div class="fld">
      <label class="lb" for="slot-maker">Brand</label>
      <PresetSelect id="slot-maker" options={makerOptions} value={vendor} onchange={pickMaker} disabled={loading || saving}
                    placeholder={loading ? 'Loading' : 'Pick a brand'} />
    </div>
    <div class="fld">
      <label class="lb" for="slot-filament">Filament</label>
      <PresetSelect id="slot-filament" options={filamentOptions} value={title} onchange={pickFilament} disabled={loading || saving || !vendor}
                    placeholder={loading ? 'Loading' : vendor ? 'Pick a filament' : 'Pick a brand first'} />
    </div>
  </div>
  <p class="muted tiny hint">
    {plain ? "The list of brands isn't available right now, so only plain filaments are here." : 'Sets the material and its temperature window.'}
  </p>

  <div class="two">
    <label class="fld">
      <span class="lb">Material</span>
      <input class="input" type="text" bind:value={form.tray_type} maxlength="16" disabled={saving} />
    </label>
    <label class="fld">
      <span class="lb">Color</span>
      <span class="colorrow">
        <input class="swatch" type="color" bind:value={form.color} disabled={saving}
               aria-label="Filament color" />
        <input class="input mono" type="text" bind:value={form.color} maxlength="7" disabled={saving} />
      </span>
    </label>
  </div>

  <div class="two">
    <label class="fld">
      <span class="lb">Nozzle min °C</span>
      <input class="input" type="number" min="150" max="350" bind:value={form.nozzle_temp_min} disabled={saving} />
    </label>
    <label class="fld">
      <span class="lb">Nozzle max °C</span>
      <input class="input" type="number" min="150" max="350" bind:value={form.nozzle_temp_max} disabled={saving} />
    </label>
  </div>
  {#if !tempsSane}
    <p class="warn tiny">The maximum has to be above the minimum, and at or below 350 °C.</p>
  {/if}

  {#if confirmClear}
    <p class="cq">Clear {slotLabel} back to "unknown filament"?</p>
  {/if}
  {#if err}<p class="err">{err}</p>{/if}

  {#snippet footer()}
    {#if confirmClear}
      <button class="btn btn-ghost btn-sm" onclick={() => (confirmClear = false)} disabled={clearing}>Cancel</button>
      <button class="btn btn-danger btn-sm" onclick={clearSlot} disabled={clearing}>
        {clearing ? 'Clearing' : 'Clear slot'}
      </button>
    {:else}
      <button class="btn btn-ghost btn-sm clr" onclick={() => (confirmClear = true)} disabled={saving}>Clear slot</button>
      <button class="btn btn-ghost btn-sm" onclick={() => onclose()} disabled={saving}>Cancel</button>
      <button class="btn btn-primary btn-sm" onclick={save} disabled={saving || !tempsSane || !form.tray_type}>
        {saving ? 'Saving' : 'Save'}
      </button>
    {/if}
  {/snippet}
</ModalShell>

<style>
  .fld { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.9rem; }
  .lb { font-size: 0.8rem; font-weight: 600; color: var(--ophq-text-2); }
  .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.8rem; }
  .colorrow { display: flex; gap: 0.45rem; align-items: center; }
  .swatch { width: 42px; height: 34px; padding: 2px; border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-bg-2); cursor: pointer; flex: 0 0 auto; }
  .tiny { font-size: 0.78rem; }
  .hint { margin: -0.5rem 0 0.9rem; }
  .warn { color: var(--ophq-warn); margin: 0 0 0.6rem; }
  .cq { margin: 0.4rem 0 0; font-size: 0.9rem; }
  .err { color: var(--ophq-danger); font-size: 0.88rem; margin: 0.6rem 0 0; }
  .clr { margin-right: auto; color: var(--ophq-danger); }
</style>
