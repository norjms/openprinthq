<script>
  // Bed ejection and continuous printing (#20). The engine does the work, so it also runs with no page open: after a
  // print it waits for the bed to cool, sends the profile's steps, and lets the next job start.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { can } from '#lib/rights.js';
  import EjectProfileEditor from '#lib/components/EjectProfileEditor.svelte';
  import { EMPTY } from '#lib/ejectSteps.js';

  let { printerId, connected = false, kind = '', status = null } = $props();
  const klipper = $derived((kind || '').toLowerCase() === 'klipper');

  let profiles = $state(null), now = $state(null), old = $state(null), missing = $state(false);
  let editing = $state(null), sure = $state(false), busy = $state(false), msg = $state(null);
  const mine = $derived(profiles?.find((p) => p.id === now?.ejection_profile_id) || null);
  const say = (e) => (msg = { k: 'err', t: e?.message || 'That did not work. Try again.' });

  async function load() {
    try { [profiles, now] = await Promise.all([api.ejectionProfiles(), api.ejectStatus(printerId)]); }
    catch (e) { if (e.status === 404) missing = true; else say(e); }
    // The macro this page kept before the engine ejected by itself
    const all = $can.owner ? await api.printerAutomation().catch(() => ({})) : {};
    const c = all?.[printerId];
    old = c?.eject_gcode?.trim() ? c : null;
  }
  onMount(() => {
    load();
    const t = setInterval(() => { if (!missing && !document.hidden) api.ejectStatus(printerId).then((s) => (now = s)).catch(() => {}); }, 10000);
    return () => clearInterval(t);
  });

  async function set(patch) {
    busy = true; msg = null;
    try { await api.updatePrinter(printerId, patch); now = await api.ejectStatus(printerId); msg = { k: 'ok', t: 'Saved.' }; }
    catch (e) { say(e); }
    finally { busy = false; }
  }
  const pick = (id) => set({ ejection_profile_id: id ? Number(id) : null, ...(id ? {} : { auto_eject: false }) });
  async function saved(p) {
    const first = editing.first, took = editing.took;
    editing = null;
    profiles = [...profiles.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name));
    if (first) await set({ ejection_profile_id: p.id });
    if (took) { await api.savePrinterAutomation({ [printerId]: { auto_eject: false, eject_gcode: '' } }).then(() => (old = null)).catch(say); }
  }
  async function eject() {
    busy = true; msg = null; sure = false;
    try { now = await api.ejectNow(printerId); msg = { k: 'ok', t: 'It ejects as soon as the bed is cool enough.' }; }
    catch (e) { say(e); }
    finally { busy = false; }
  }
  const idle = $derived(!/print|run|pause|prepare/i.test(String(status?.state || '')));
</script>

<div class="card card-pad eject" data-testid="eject">
  <span class="eyebrow">Bed ejection &amp; continuous printing</span> <span class="chip warn">Trial</span>
  <p class="muted intro">After a print the printer pushes the part off the plate by itself and the queue goes on with the next job, also when no page is open. A print that failed or was stopped always waits for somebody.</p>
  <p class="old" data-testid="eject-trial"><b>This is a trial and has never run on a real printer.</b> It moves the toolhead with nobody there, and a wrong step can damage the printer. Try each step by hand first, and stay beside the printer for the first prints.</p>
  {#if missing}
    <p class="muted">The print engine on this farm is too old for this. Update it first.</p>
  {:else if profiles && now}
    {#if old}
      <p class="old">This printer still has a macro from before. It no longer runs by itself.
        <button class="btn btn-ghost btn-sm" onclick={() => (editing = { first: true, took: true, profile: { ...EMPTY, name: 'My eject macro', gcode: old.eject_gcode } })}>Make a profile of it</button></p>
    {/if}
    <div class="line">
      <label><span>Ejection profile</span>
        <select class="input" value={String(now.ejection_profile_id ?? '')} onchange={(e) => pick(e.currentTarget.value)} disabled={busy || !$can.owner}>
          <option value="">None</option>
          {#each profiles as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
        </select>
      </label>
      {#if $can.owner}
        {#if mine}<button class="btn btn-ghost btn-sm" onclick={() => (editing = { profile: mine })}>Edit</button>{/if}
        <button class="btn btn-ghost btn-sm" onclick={() => (editing = { first: true })}>New profile</button>
      {/if}
    </div>
    {#if mine}
      <label class="opt"><input type="checkbox" checked={now.auto_eject} onchange={(e) => set({ auto_eject: e.currentTarget.checked })} disabled={busy || !$can.owner} />
        <span>Eject by itself after every finished print</span></label>
      <div class="line">
        {#if sure}
          <span>The toolhead moves. Is the way clear?</span>
          <button class="btn btn-primary btn-sm" onclick={eject} disabled={busy}>Eject</button>
          <button class="btn btn-ghost btn-sm" onclick={() => (sure = false)}>Cancel</button>
        {:else}
          <button class="btn btn-ghost btn-sm" onclick={() => (sure = true)} disabled={!connected || !idle || now.ejecting} title={!connected ? 'The printer is offline' : idle ? '' : 'The printer is busy'}>⏏ Eject now</button>
        {/if}
      </div>
    {/if}
    {#if now.ejecting}<p class="tiny" role="status">Ejecting: it waits for the bed to cool, then sends the steps.</p>
    {:else if now.last}<p class={now.last.ok ? 'ok tiny' : 'err tiny'}>Last eject: {now.last.ok ? 'the plate is clear' : now.last.reason}.</p>{/if}
    {#if now.consecutive_ejects > 0}<p class="muted tiny">{now.consecutive_ejects} in a row since somebody last looked{mine?.max_consecutive ? `, of at most ${mine.max_consecutive}` : ''}.</p>{/if}
  {:else if !msg}<p class="muted tiny">Loading</p>{/if}
  {#if msg}<p class="{msg.k} tiny" role={msg.k === 'err' ? 'alert' : 'status'}>{msg.t}</p>{/if}
</div>

{#if editing}
  <EjectProfileEditor profile={editing.profile} {klipper} onclose={() => (editing = null)} onsaved={saved}
    ondeleted={(id) => { editing = null; profiles = profiles.filter((p) => p.id !== id); load(); }} />
{/if}

<style>
  .eject { margin-top: 1.2rem; }
  .intro { font-size: 0.86rem; margin: 0.3rem 0 1rem; max-width: 72ch; }
  .line { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.5rem; margin: 0.6rem 0; font-size: 0.88rem; }
  .line label { min-width: 220px; }
  .line label span { display: block; font-size: 0.8rem; color: var(--ophq-text-2); margin-bottom: 0.25rem; }
  .line > span { align-self: center; }
  .opt { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; margin: 0.8rem 0; }
  .opt input { width: auto; accent-color: var(--ophq-primary); }
  .old { font-size: 0.88rem; border-left: 3px solid var(--ophq-warning, var(--ophq-primary)); padding-left: 0.7rem; }
  .tiny { font-size: 0.82rem; margin: 0.5rem 0 0; }
  .ok { color: var(--ophq-success); }
  .err { color: var(--ophq-danger); }
</style>
