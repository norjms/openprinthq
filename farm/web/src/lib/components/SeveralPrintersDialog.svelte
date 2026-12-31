<script>
  // Load, unload or send a command to several printers at once. Only printers that are on and not printing can be
  // picked, and nothing is sent before the second button, which names what happens and where.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import ModalShell from '#lib/components/ModalShell.svelte';
  import { api } from '#lib/api.js';
  import { loadSlots, onEach, sameSlot, whyNot } from '#lib/severalPrinters.js';

  let { printers, onclose } = $props();
  const WHAT = [['load', 'Load filament'], ['unload', 'Unload filament'], ['command', 'Send a command']];
  let what = $state('load');
  let picked = $state({});
  let slots = $state({});        // printer id -> tray id
  let command = $state('');
  let asking = $state(false);
  let busy = $state(false);
  let results = $state({});

  const usable = $derived(printers.filter((p) => !whyNot(p, what)));
  const chosen = $derived(usable.filter((p) => picked[p.id]));
  const codes = $derived([...new Set(usable.flatMap((p) => loadSlots(p.live).map((s) => s.code)))].sort());
  const ready = $derived(chosen.length > 0 && (what === 'command' ? !!command.trim() : what === 'unload' || chosen.every((p) => slots[p.id] != null)));
  const names = $derived(chosen.map((p) => p.name).join(', '));

  function setWhat(v) { what = v; asking = false; results = {}; }
  function all(on) { picked = Object.fromEntries(usable.map((p) => [p.id, on])); asking = false; }
  function everySlot(code) { slots = { ...slots, ...sameSlot(usable, code) }; asking = false; }

  async function go() {
    busy = true; results = {};
    const line = command.trim();
    results = await onEach(chosen,
      (p) => (what === 'load' ? api.amsLoad(p.id, slots[p.id]) : what === 'unload' ? api.amsUnload(p.id) : api.sendGcode(p.id, line)),
      what === 'load' ? 'Loading' : what === 'unload' ? 'Unloading' : 'Sent');
    busy = false; asking = false;
  }
</script>

<ModalShell title="Several printers" subtitle="One action on every printer you pick" width="640px" {busy} {onclose}>
  <div class="ah-seg" role="group" aria-label="What to do">
    {#each WHAT as [k, l] (k)}<button type="button" aria-pressed={what === k} disabled={busy} onclick={() => setWhat(k)}>{l}</button>{/each}
  </div>

  {#if what === 'command'}
    <label class="fld" for="several-cmd">G-code or the name of a macro
      <textarea id="several-cmd" class="input mono" rows="2" spellcheck="false" autocapitalize="off" disabled={busy} bind:value={command} oninput={() => (asking = false)}></textarea></label>
    <p class="muted tiny">Every picked printer gets exactly this. Macros have the names each printer's own configuration gives them, so a macro one printer lacks fails there and says so.</p>
  {:else if what === 'load' && codes.length}
    <label class="fld" for="several-slot">The same slot on every printer
      <select id="several-slot" class="input" disabled={busy} onchange={(e) => e.currentTarget.value && everySlot(e.currentTarget.value)}>
        <option value="">Pick for each printer below</option>
        {#each codes as c (c)}<option value={c}>{c}</option>{/each}
      </select></label>
  {/if}

  <div class="pickhead"><b>Printers</b>
    <button type="button" class="btn btn-ghost btn-sm" disabled={busy || !usable.length} onclick={() => all(chosen.length !== usable.length)}>{usable.length && chosen.length === usable.length ? 'Pick none' : 'Pick all that can'}</button></div>
  <ul>
    {#each printers as p (p.id)}
      {let no = $derived(whyNot(p, what))}
      {let r = $derived(results[p.id])}
      <li class:no={!!no}>
        <label><input type="checkbox" checked={!no && !!picked[p.id]} disabled={!!no || busy} onchange={(e) => { picked = { ...picked, [p.id]: e.currentTarget.checked }; asking = false; }} />
          <span>{p.name}</span></label>
        {#if no}<span class="muted tiny">{no}</span>
        {:else if what === 'load'}
          <select class="input" aria-label="Slot on {p.name}" disabled={busy} value={slots[p.id] ?? ''} onchange={(e) => { slots = { ...slots, [p.id]: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) }; asking = false; }}>
            <option value="">Pick a slot</option>
            {#each loadSlots(p.live) as s (s.trayId)}<option value={s.trayId}>{s.code}, {s.type}</option>{/each}
          </select>
        {/if}
        {#if r}<span class="res {r.ok ? 'ok' : 'bad'}" role="status">{r.text}</span>{/if}
      </li>
    {/each}
  </ul>

  {#if asking}
    <div class="ah-banner" role="alert"><span>
      {#if what === 'command'}Send <span class="mono">{command.trim()}</span> to {names}? It runs at once. A wrong move or temperature can damage a printer.
      {:else}{what === 'load' ? 'Load' : 'Unload'} filament on {names}? {chosen.length === 1 ? 'The nozzle heats up and the filament moves.' : 'The nozzles heat up and the filament moves.'}{/if}</span></div>
  {/if}

  {#snippet footer()}
    {#if asking}
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={() => (asking = false)}>Back</button>
      <button type="button" class="btn btn-primary btn-sm" disabled={busy} onclick={go}>{busy ? 'Sending' : `Yes, on ${chosen.length} printer${chosen.length === 1 ? '' : 's'}`}</button>
    {:else}
      <button type="button" class="btn btn-ghost btn-sm" onclick={onclose}>Close</button>
      <button type="button" class="btn btn-primary btn-sm" disabled={!ready} onclick={() => (asking = true)}>{what === 'load' ? 'Load' : what === 'unload' ? 'Unload' : 'Send'}</button>
    {/if}
  {/snippet}
</ModalShell>

<style>
  .fld { display: grid; gap: 6px; margin-top: 14px; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  .tiny { font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .pickhead { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; }
  ul { list-style: none; margin: 6px 0 12px; padding: 0; }
  li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 0; border-top: 1px solid var(--ah-row-line); }
  li label { flex: 1 1 160px; display: flex; align-items: center; gap: 10px; min-width: 0; }
  li.no label { opacity: 0.6; }
  li input { width: auto; accent-color: var(--ah-accent); }
  li select { width: 190px; }
  .res { font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .res.ok { color: var(--ah-chip-ok-text); }
  .res.bad { color: var(--ah-chip-bad-text); flex-basis: 100%; }
</style>
