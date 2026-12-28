<script>
  import { withSides } from '#lib/nozzles.js';
  import Icon from '#lib/components/AppIcon.svelte';
  // Filament / Hotends. The filament tab is the AMS slot grid, pick a slot,
  // load it, edit what's in it, dry a unit. The hotends tab reports what nozzle
  // hardware is fitted.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  //
  // Hotends is read-only on purpose: the engine has no write path for nozzle
  // type, diameter or rack slot, so a control here would be a lie.
  import { api } from '#lib/api.js';
  import SlotEditModal from '#lib/components/SlotEditModal.svelte';
  import { nozzleType } from '#lib/models.js';
  import { filamentUnits, filamentExternals, filamentRack, isDarkColor } from '#lib/filamentSlots.js';
  import { currentOf } from '#lib/slotPicker.js';

  let {
    printerId, status = null, isBambu = true, refresh = () => {}
  } = $props();

  const st = $derived(status || {});
  const connected = $derived(!!st.connected);

  let tab = $state('filament');

  // ---- units ------------------------------------------------------------
  // Tray ids and slot codes come from #lib/filamentSlots, which numbers them as
  // Bambu Studio and the engine do (rack AMS, AMS-HT, per-hotend inputs).
  const units = $derived(filamentUnits(st));
  const externals = $derived(filamentExternals(st));
  // A rack printer (the H3C) is drawn as OrcaSlicer draws it: one position per
  // hotend, its spool above and the hotend below, joined by the feed line.
  const rackView = $derived(filamentRack(st));

  // What the filament in a slot is called ("Push Plastic PETG"), from the id the printer keeps for it. A plain material needs no name.
  let known = $state([]);
  $effect(() => {
    if (!isBambu) return;
    const id = printerId;
    api.slotFilaments(id).then((r) => { if (id === printerId) known = r.filaments || []; }).catch(() => {});
  });
  const nameOf = (raw) => { const f = raw?.tray_type ? currentOf(known, raw) : null; return f && f.vendor !== 'Generic' ? f.title : ''; };

  const hasAnything = $derived(units.length > 0 || externals.length > 0 || !!rackView);

  // ---- selection + actions ------------------------------------------------
  let picked = $state(null);        // trayId
  let busy = $state(null);
  let msg = $state(null);
  let confirm = $state(null);       // 'load' | 'unload'
  let editing = $state(null);       // { amsId, trayIdx, label, current }
  let dryOpen = $state(null);       // ams id
  let dryForm = $state({});

  const pickedLabel = $derived.by(() => {
    if (rackView) {
      const p = rackView.positions.find((x) => x.spool && x.spool.trayId === picked);
      if (p) return `spool ${p.pos}`;
    }
    for (const u of units) for (const s of u.slots) if (s.trayId === picked) return s.code;
    for (const e of externals) if (e.trayId === picked) return e.code;
    return null;
  });

  async function doLoad() {
    busy = 'load'; msg = null;
    try {
      await api.amsLoad(printerId, picked);
      msg = { ok: true, text: `Load command sent for ${pickedLabel}.` };
      await refresh();
    } catch (e) { msg = { ok: false, text: e?.message || 'Load failed.' }; }
    finally { busy = null; confirm = null; }
  }
  async function doUnload() {
    busy = 'unload'; msg = null;
    try {
      await api.amsUnload(printerId);
      msg = { ok: true, text: 'Unload command sent.' };
      await refresh();
    } catch (e) { msg = { ok: false, text: e?.message || 'Unload failed.' }; }
    finally { busy = null; confirm = null; }
  }
  async function toggleBackup() {
    busy = 'backup'; msg = null;
    try { await api.amsBackup(printerId, !st.ams_filament_backup); await refresh(); }
    catch (e) { msg = { ok: false, text: e?.message || 'Could not change auto refill.' }; }
    finally { busy = null; }
  }
  async function reread(s) {
    busy = 'rfid' + s.code; msg = null;
    try { await api.amsSlotRefresh(printerId, s.amsId, s.trayIdx); await refresh(); }
    catch (e) { msg = { ok: false, text: e?.message || 'Could not re-read the tag.' }; }
    finally { busy = null; }
  }
  async function startDry(u) {
    const f = dryForm[u.id] || {};
    busy = 'dry' + u.id; msg = null;
    try {
      await api.dryingStart(printerId, {
        ams_id: u.id,
        temp: Number(f.temp ?? u.dryTarget ?? 45) || 45,
        duration: Number(f.duration ?? 4) || 4,
        filament: f.filament ?? u.dryFilament ?? (u.slots.find((s) => !s.empty)?.type || 'PLA')
      });
      msg = { ok: true, text: `Drying started on ${u.label}.` };
      dryOpen = null;
      await refresh();
    } catch (e) { msg = { ok: false, text: e?.message || 'Could not start drying.' }; }
    finally { busy = null; }
  }
  async function stopDry(u) {
    busy = 'dry' + u.id; msg = null;
    try { await api.dryingStop(printerId, u.id); msg = { ok: true, text: 'Drying stopped.' }; await refresh(); }
    catch (e) { msg = { ok: false, text: e?.message || 'Could not stop drying.' }; }
    finally { busy = null; }
  }
  function setDry(id, k, v) { dryForm = { ...dryForm, [id]: { ...(dryForm[id] || {}), [k]: v } }; }

  // ---- hotends ------------------------------------------------------------
  const rack = $derived.by(() => {
    const r = (st.nozzle_rack || []).filter((n) => Number(n.id) >= 16 && (n.nozzle_type || Number(n.nozzle_diameter) > 0));
    if (!r.length) return [];
    const base = Math.min(...r.map((n) => Number(n.id)));
    return r.map((n) => ({ ...n, pos: Number(n.id) - base + 1 }));
  });
  const toolhead = $derived.by(() => {
    const head = (st.nozzle_rack || []).filter((n) => Number(n.id) < 16);
    const real = (n) => !!(n.serial_number && String(n.serial_number).toUpperCase() !== 'N/A' && Number(n.max_temp) > 0);
    const known = (n) => {
      const t = String(n.nozzle_type || '').trim().toUpperCase();
      return (t && t !== 'N/A') || Number(n.nozzle_diameter) > 0;
    };
    let list = rack.length ? head.filter(real) : head.filter(known);
    // A printer that names only one of its two nozzles here still lists both among its nozzles.
    if (!rack.length && (st.nozzles?.length || 0) > list.length) {
      list = st.nozzles.map((n, i) => ({ id: i, nozzle_type: n.nozzle_type, nozzle_diameter: n.nozzle_diameter }));
    }
    return withSides(list);
  });
  const hasHotendInfo = $derived(toolhead.length > 0 || rack.length > 0 || !!rackView);

  const hours = (s) => (s == null ? '' : `${Math.round(s / 3600)} h printed`);
  function hotTip(p) {
    const n = p.nozzle;
    if (!n) return `Hotend ${p.pos}: not reported`;
    return [
      `Hotend ${p.pos}`,
      `${n.diameter} mm ${n.material || n.code}`.trim(),
      n.flowLong,
      n.maxTemp ? `max ${n.maxTemp}°C` : '',
      hours(n.printTimeS),
      n.switchCount != null ? `${n.switchCount} swaps` : ''
    ].filter(Boolean).join(' · ');
  }
  const tempText = (n) => (n?.currentTemp == null ? '–' : String(n.currentTemp));
</script>

{#if isBambu && (hasAnything || hasHotendInfo)}
<div class="card fp">
  <div class="tabs" role="tablist" aria-label="Filament and hotends">
    <button role="tab" aria-selected={tab === 'filament'} class:on={tab === 'filament'}
            onclick={() => (tab = 'filament')}>Filament</button>
    <button role="tab" aria-selected={tab === 'hotends'} class:on={tab === 'hotends'}
            onclick={() => (tab = 'hotends')}>Hotends</button>
  </div>

  {#if tab === 'filament'}
    {#if !hasAnything}
      <p class="empty">No multi-material unit or external spool detected.</p>
    {:else}
      {#if rackView}
        {@const ru = rackView.unit}
        <div class="rackwrap">
          {#if ru}
            <header class="ghead">
              <span class="gname">{ru.label}</span>
              <span class="gmeta">
                {#if ru.humidity != null}
                  <span class="hum" title="Humidity"><Icon name="droplet" size={12} /> {ru.humidity}%</span>
                {/if}
                {#if ru.temp != null}<span class="hum mono">{ru.temp.toFixed(1)}°</span>{/if}
                {#if ru.canDry}
                  {#if ru.drying}
                    <button data-needs="control" class="dryb on" onclick={() => stopDry(ru)} disabled={busy === 'dry' + ru.id}
                            data-tip="Drying now, stop it" aria-label="Stop drying">Drying</button>
                  {:else}
                    <button data-needs="control" class="dryb" onclick={() => (dryOpen = dryOpen === ru.id ? null : ru.id)}
                            disabled={!connected} data-tip="Dry the dryer slots" aria-label="Dry the dryer slots">Dry</button>
                  {/if}
                {/if}
              </span>
            </header>

            {#if dryOpen === ru.id && !ru.drying}
              <div class="dryrow">
                <label>Filament
                  <input class="input xs" type="text" value={dryForm[ru.id]?.filament ?? (ru.dryFilament || ru.slots.find((s) => !s.empty)?.type || 'PLA')}
                         oninput={(e) => setDry(ru.id, 'filament', e.currentTarget.value)} /></label>
                <label>°C
                  <input class="input xs mono" type="number" min="45" max="85" value={dryForm[ru.id]?.temp ?? (ru.dryTarget || 45)}
                         oninput={(e) => setDry(ru.id, 'temp', e.currentTarget.value)} /></label>
                <label>hours
                  <input class="input xs mono" type="number" min="1" max="24" value={dryForm[ru.id]?.duration ?? 4}
                         oninput={(e) => setDry(ru.id, 'duration', e.currentTarget.value)} /></label>
                <button class="btn btn-primary btn-sm" onclick={() => startDry(ru)} disabled={busy === 'dry' + ru.id}>
                  {busy === 'dry' + ru.id ? 'Starting' : 'Dry'}
                </button>
              </div>
            {/if}
          {/if}

          <div class="rackscroll"><div class="rack" style="--n:{rackView.positions.length}; grid-template-columns:repeat({rackView.positions.length * 2 + 2}, minmax(0, 1fr))" role="group" aria-label="Spools and the hotends they feed">
            {#if rackView.dryer?.box}
              {@const b = rackView.dryer.box}
              <div class="dbox" style="grid-row:{b.row}; grid-column:{b.from * 2 - 1} / {b.to * 2 + 3}" aria-hidden="true">
                {#if rackView.dryer.humidity != null}
                  <span class="dlabel"><Icon name="droplet" size={11} /> {rackView.dryer.humidity}%</span>
                {/if}
              </div>
            {/if}
            {#each rackView.positions as p (p.pos)}
              {@const sp = p.spool}
              <div class="rcell" class:indryer={p.inDryer && !rackView.dryer?.box}
                   style="grid-row:{p.pos % 2 === 0 ? 1 : 2}; grid-column:{p.pos * 2 - 1} / {p.pos * 2 + 3}">
                <div class="sbar">
                  <span class="rnum">{p.pos}</span>
                  {#if sp?.ext}
                    <span class="rext">Ext</span>
                  {:else if sp}
                    <span class="sicons">
                      <button data-needs="control" class="sic" onclick={() => reread(sp)} disabled={!connected || busy === 'rfid' + sp.code}
                              data-tip="Re-read the RFID tag" aria-label={`Re-read the tag on spool ${p.pos}`}><Icon name="refresh" size={12} /></button>
                      <button data-needs="control" class="sic" onclick={() => (editing = { amsId: sp.amsId, trayIdx: sp.trayIdx, label: `${ru?.label || ''} slot ${p.pos}`.trim(), current: { ...sp.raw, tray_type: sp.type } })}
                              disabled={!connected}
                              data-tip="Set what's in this slot" aria-label={`Edit spool ${p.pos}`}><Icon name="edit" size={12} /></button>
                    </span>
                  {/if}
                </div>
                {#if sp}
                  <button class="slot" class:dark={!sp.empty && isDarkColor(sp.color)} class:empty={sp.empty} class:active={sp.active} class:picked={picked === sp.trayId}
                          style={sp.color && !sp.empty ? `--sc:${sp.color}` : ''}
                          onclick={() => (picked = picked === sp.trayId ? null : sp.trayId)}
                          disabled={sp.empty} aria-pressed={picked === sp.trayId}
                          title={nameOf(sp.raw) || undefined}
                          aria-label={`Spool ${p.pos}${sp.ext ? ', external' : ''}: ${sp.empty ? 'empty' : nameOf(sp.raw) || sp.type}${sp.remain != null && !sp.empty ? `, ${sp.remain}% left` : ''}`}>
                    <span class="stype">{sp.empty ? 'Empty' : sp.type}</span>
                    {#if sp.remain != null && !sp.empty}<span class="srem mono">{sp.remain}%</span>{/if}
                    {#if sp.active}<span class="sactive" aria-hidden="true"></span>{/if}
                  </button>
                {:else}
                  <span class="slot empty"><span class="stype">None</span></span>
                {/if}
              </div>
              <div class="rline" class:on={p.feeding}
                   style="grid-row:{p.pos % 2 === 0 ? '2 / 4' : '3 / 4'}; grid-column:{p.pos * 2} / {p.pos * 2 + 2};{p.feeding && sp?.color ? ` --lc:${sp.color}` : ''}"
                   aria-hidden="true"></div>
              <div class="rhot" class:taken={p.nozzle?.taken} style="grid-row:4; grid-column:{p.pos * 2} / {p.pos * 2 + 2}" data-tip={hotTip(p)}>
                <span class="noz" style={p.nozzle?.color ? `--nc:${p.nozzle.color}` : ''} aria-hidden="true"></span>
                <b class="mono">{p.nozzle?.diameter || '–'}</b>
                <span class="hty">{p.nozzle?.flow || p.nozzle?.code || ''}</span>
              </div>
            {/each}
          </div></div>
        </div>
      {:else}
        <div class="groups">
          {#each units as u (u.id)}
            <section class="grp">
              <header class="ghead">
                <span class="gname">
                  {u.label}
                  {#if u.side}<span class="side {u.side === 'L' ? 'l' : 'r'}">{u.side}</span>{/if}
                </span>
                <span class="gmeta">
                  {#if u.humidity != null}
                    <span class="hum" title="Humidity"><Icon name="droplet" size={12} /> {u.humidity}%</span>
                  {/if}
                  {#if u.temp != null}<span class="hum mono">{u.temp.toFixed(1)}°</span>{/if}
                  {#if u.canDry}
                    {#if u.drying}
                      <button data-needs="control" class="dryb on" onclick={() => stopDry(u)} disabled={busy === 'dry' + u.id}
                              data-tip="Drying now, stop it" aria-label="Stop drying">Drying</button>
                    {:else}
                      <button data-needs="control" class="dryb" onclick={() => (dryOpen = dryOpen === u.id ? null : u.id)}
                              disabled={!connected} data-tip="Dry this unit" aria-label="Dry this unit">Dry</button>
                    {/if}
                  {/if}
                </span>
              </header>

              {#if dryOpen === u.id && !u.drying}
                <div class="dryrow">
                  <label>Filament
                    <input class="input xs" type="text" value={dryForm[u.id]?.filament ?? (u.dryFilament || u.slots.find((s) => !s.empty)?.type || 'PLA')}
                           oninput={(e) => setDry(u.id, 'filament', e.currentTarget.value)} /></label>
                  <label>°C
                    <input class="input xs mono" type="number" min="45" max="85" value={dryForm[u.id]?.temp ?? (u.dryTarget || 45)}
                           oninput={(e) => setDry(u.id, 'temp', e.currentTarget.value)} /></label>
                  <label>hours
                    <input class="input xs mono" type="number" min="1" max="24" value={dryForm[u.id]?.duration ?? 4}
                           oninput={(e) => setDry(u.id, 'duration', e.currentTarget.value)} /></label>
                  <button class="btn btn-primary btn-sm" onclick={() => startDry(u)} disabled={busy === 'dry' + u.id}>
                    {busy === 'dry' + u.id ? 'Starting' : 'Dry'}
                  </button>
                </div>
              {/if}

              <div class="slots" style="--n:{u.slots.length}">
                {#each u.slots as s (s.code)}
                  {@const name = nameOf(s.raw)}
                  <div class="slotwrap">
                    <div class="sbar">
                      <span class="scode">{s.code}</span>
                      <span class="sicons">
                        <button data-needs="control" class="sic" onclick={() => reread(s)} disabled={!connected || busy === 'rfid' + s.code}
                                data-tip="Re-read the RFID tag" aria-label={`Re-read the tag in ${s.code}`}><Icon name="refresh" size={13} /></button>
                        <button data-needs="control" class="sic" onclick={() => (editing = { amsId: s.amsId, trayIdx: s.trayIdx, label: s.code, current: { ...s.raw, tray_type: s.type } })}
                                disabled={!connected}
                                data-tip="Set what's in this slot" aria-label={`Edit ${s.code}`}><Icon name="edit" size={13} /></button>
                      </span>
                    </div>
                    <button class="slot" class:dark={isDarkColor(s.color)} class:empty={s.empty} class:active={s.active} class:picked={picked === s.trayId}
                            style={s.color ? `--sc:${s.color}` : ''}
                            onclick={() => (picked = picked === s.trayId ? null : s.trayId)}
                            disabled={s.empty}
                            aria-pressed={picked === s.trayId}
                            aria-label={`${s.code}: ${s.empty ? 'empty' : name || s.type}${s.remain != null ? `, ${s.remain}% left` : ''}`}
                            title={name || undefined}>
                      <span class="stype">{s.empty ? 'Empty' : s.type}</span>
                      {#if name}<span class="srem sname">{name}</span>{/if}
                      {#if s.remain != null && !s.empty}<span class="srem mono">{s.remain}%</span>{/if}
                      {#if s.active}<span class="sactive" aria-hidden="true"></span>{/if}
                    </button>
                  </div>
                {/each}
              </div>
            </section>
          {/each}

          {#if externals.length}
            <section class="grp">
              <header class="ghead"><span class="gname">External</span></header>
              <div class="slots" style="--n:{externals.length}">
                {#each externals as e (e.trayId)}
                  <div class="slotwrap">
                    <div class="sbar"><span class="scode">{e.code}</span></div>
                    <button class="slot" class:dark={isDarkColor(e.color)} class:empty={e.empty} class:active={e.active} class:picked={picked === e.trayId}
                            style={e.color ? `--sc:${e.color}` : ''}
                            onclick={() => (picked = picked === e.trayId ? null : e.trayId)}
                            disabled={e.empty} aria-pressed={picked === e.trayId}
                            aria-label={`${e.code}: ${e.empty ? 'empty' : e.type}`}>
                      <span class="stype">{e.empty ? 'Empty' : e.type}</span>
                      {#if e.remain != null && !e.empty}<span class="srem mono">{e.remain}%</span>{/if}
                      {#if e.active}<span class="sactive" aria-hidden="true"></span>{/if}
                    </button>
                  </div>
                {/each}
              </div>
            </section>
          {/if}
        </div>
      {/if}

      <div data-needs="control" class="foot">
        {#if units.length}
          <label class="refill" data-tip="Switch to another spool of the same type when one runs out">
            <input type="checkbox" checked={!!st.ams_filament_backup} disabled={!connected || busy === 'backup'}
                   onchange={toggleBackup} />
            <span>Auto Refill</span>
          </label>
        {/if}
        <span class="sp"></span>
        {#if confirm === 'unload'}
          <span class="cq">Unload the filament in the hotend?</span>
          <button class="btn btn-ghost btn-sm" onclick={() => (confirm = null)} disabled={!!busy}>Cancel</button>
          <button class="btn btn-danger btn-sm" onclick={doUnload} disabled={!!busy}>
            {busy === 'unload' ? 'Unloading' : 'Confirm'}
          </button>
        {:else if confirm === 'load'}
          <span class="cq">Load {pickedLabel}?</span>
          <button class="btn btn-ghost btn-sm" onclick={() => (confirm = null)} disabled={!!busy}>Cancel</button>
          <button class="btn btn-primary btn-sm" onclick={doLoad} disabled={!!busy}>
            {busy === 'load' ? 'Loading' : 'Confirm'}
          </button>
        {:else}
          <button class="btn btn-ghost btn-sm" onclick={() => (confirm = 'unload')} disabled={!connected || !!busy}>
            Unload
          </button>
          <button class="btn btn-primary btn-sm" onclick={() => (confirm = 'load')}
                  disabled={!connected || picked == null || !!busy}
                  data-tip={picked == null ? 'Pick a slot first' : `Load ${pickedLabel}`}>
            Load{pickedLabel ? ` ${pickedLabel}` : ''}
          </button>
        {/if}
      </div>
    {/if}
  {:else}
    <!-- ============ hotends (read-only) ============ -->
    {#if !hasHotendInfo}
      <p class="empty">This printer doesn't report its nozzle hardware.</p>
    {:else}
      {#if rackView}
        <div class="hot">
          <div class="hrow">
            <span class="hcap">On the toolhead</span>
            {#if rackView.taken}
              <span class="hcard"><b class="mono">Hotend {rackView.taken.pos}</b>
                <span class="hmat">{rackView.taken.nozzle.diameter} mm {rackView.taken.nozzle.flow}</span></span>
            {:else}
              <span class="muted">None, every hotend is in the rack.</span>
            {/if}
          </div>
          <div class="hgrid" style="--n:{rackView.positions.length}">
            {#each rackView.positions as p (p.pos)}
              {@const n = p.nozzle}
              <div class="hrc" class:taken={n?.taken} class:heating={n?.tempState === 'heating'} data-tip={hotTip(p)}>
                <span class="hpos">{p.pos}</span>
                <span class="htemp mono">{tempText(n)}<small>/{n?.targetTemp ?? 0}°C</small></span>
                <span class="noz big" style={n?.color ? `--nc:${n.color}` : ''} aria-hidden="true"></span>
                <b class="hdia mono">{n?.diameter ? `${n.diameter} mm` : '–'}</b>
                <span class="hty">{n?.flow || n?.code || ''}</span>
              </div>
            {/each}
          </div>
          <p class="muted tiny hnote">
            Hotend hardware is reported by the printer and can't be changed from here, swap it on the machine and it'll update.
          </p>
        </div>
      {:else}
      <div class="hot">
        <div class="hrow">
          <span class="hcap">In the toolhead</span>
          <div class="hlist">
            {#each toolhead as n (n.id)}
              <span class="hcard">
                {#if n.side}<span class="hside">{n.side}</span>{/if}
                <b class="mono">{n.nozzle_diameter} mm</b>
                <span class="hmat">{nozzleType(n.nozzle_type).full || n.nozzle_type || ''}</span>
              </span>
            {:else}
              <span class="muted">No nozzle installed.</span>
            {/each}
          </div>
        </div>
        {#if rack.length}
          <div class="hrow">
            <span class="hcap">Rack</span>
            <div class="hlist">
              {#each rack as s (s.id)}
                <span class="hslot" data-tip={`Position ${s.pos} · ${s.nozzle_diameter} mm · ${nozzleType(s.nozzle_type).full || s.nozzle_type || 'nozzle'}`}>
                  <span class="hpos">P{s.pos}</span>
                  <span class="hdia mono">{s.nozzle_diameter}</span>
                  <span class="hty">{nozzleType(s.nozzle_type).short || s.nozzle_type}</span>
                </span>
              {/each}
            </div>
          </div>
        {/if}
        <p class="muted tiny hnote">
          Nozzle hardware is reported by the printer and can't be changed from here, swap it on the machine and it'll update.
        </p>
      </div>
      {/if}
    {/if}
  {/if}

  {#if msg}<p class={msg.ok ? 'ok-msg' : 'err'}>{msg.text}</p>{/if}
</div>
{/if}

{#if editing}
  <SlotEditModal printerId={printerId} amsId={editing.amsId} trayId={editing.trayIdx}
                 slotLabel={editing.label} current={editing.current}
                 onclose={() => (editing = null)} onsaved={refresh} />
{/if}

<style>
  .fp { padding: 0; overflow: clip; }      /* not hidden: the units' top rows stick to the column that scrolls */
  .tabs { display: flex; justify-content: center; gap: 0; padding: 0.4rem; border-bottom: 1px solid var(--ophq-border-soft); }
  .tabs button {
    border: 1px solid var(--ophq-border); background: var(--ophq-bg-2); color: var(--ophq-text-2);
    padding: 0.2rem 1rem; font-size: 0.82rem; cursor: pointer;
  }
  .tabs button:first-child { border-radius: var(--radius-sm) 0 0 var(--radius-sm); }
  .tabs button:last-child { border-radius: 0 var(--radius-sm) var(--radius-sm) 0; border-left: 0; }
  .tabs button.on { background: var(--ophq-primary); border-color: var(--ophq-primary); color: var(--ah-on-accent); font-weight: 600; }
  .tabs button:focus-visible { outline: 2px solid var(--ophq-primary); outline-offset: 1px; }

  .empty { margin: 0; padding: 1.2rem 0.9rem; color: var(--ophq-muted); font-size: 0.9rem; }

  .groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.5rem; padding: 0.55rem; }
  .grp { border: 1px solid var(--ophq-border); border-radius: var(--radius-sm); background: var(--ophq-bg-2); padding: 0.45rem 0.55rem; }
  .ghead { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; margin-bottom: 0.35rem; }
  /* The column beside the camera scrolls. A unit's top row (its name, humidity and Dry) stays at the column's upper edge
     while its spools are showing, so the edge never cuts through it. */
  @media (min-width: 1100px) {
    .ghead {
      position: sticky; top: 0; z-index: 3; min-height: 2.1rem; margin: -0.45rem -0.55rem 0.2rem; padding: 0.3rem 0.55rem;
      border-radius: var(--radius-sm) var(--radius-sm) 0 0; background: color-mix(in srgb, var(--ah-solid-panel) 88%, transparent);
      backdrop-filter: var(--ah-blur); -webkit-backdrop-filter: var(--ah-blur);
    }
    .rackwrap .ghead { margin: -0.55rem -0.65rem 0.35rem; padding: 0.3rem 0.65rem; border-radius: 0; }
  }
  .gname { font-weight: 600; font-size: 0.9rem; display: inline-flex; align-items: center; gap: 0.4rem; }
  .side { font-size: 0.66rem; font-weight: 700; padding: 0.05rem 0.35rem; border-radius: 4px; background: var(--ophq-success); color: #06210f; }
  .side.l { background: var(--ophq-primary); color: var(--ah-on-accent); }
  .gmeta { display: inline-flex; align-items: center; gap: 0.5rem; }
  .hum { font-size: 0.78rem; color: var(--ophq-text-2); white-space: nowrap; }
  .dryb { border: 1px solid var(--ophq-border); background: var(--ophq-surface); color: var(--ophq-text-2); border-radius: 999px; padding: 0.1rem 0.5rem; font-size: 0.76rem; cursor: pointer; }
  .dryb.on { border-color: var(--ophq-accent); color: var(--ophq-accent); background: color-mix(in srgb, var(--ophq-accent) 14%, transparent); }
  .dryb:disabled { opacity: 0.45; cursor: default; }

  .dryrow { display: flex; align-items: flex-end; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.6rem; }
  .dryrow label { display: inline-flex; flex-direction: column; gap: 0.15rem; font-size: 0.74rem; color: var(--ophq-muted); }
  .input.xs { max-width: 5.5rem; padding: 0.2rem 0.35rem; font-size: 0.82rem; }

  /* Slots keep a sane width when there are only one or two of them, instead of
     one external spool stretching the width of the card. */
  .slots { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 0.45rem; max-width: calc(var(--n) * 8.5rem); }
  .slotwrap { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
  .sbar { display: flex; align-items: center; justify-content: space-between; gap: 0.2rem; }
  .scode { font-size: 0.68rem; color: var(--ophq-muted); font-weight: 700; letter-spacing: 0.04em; }
  .sicons { display: inline-flex; gap: 0.1rem; }
  .sic { border: 0; background: none; color: var(--ophq-muted); cursor: pointer; font-size: 0.78rem; padding: 0 0.15rem; }
  .sic:hover:not(:disabled) { color: var(--ophq-primary-2); }
  .sic:disabled { opacity: 0.4; cursor: default; }

  .slot {
    position: relative; min-height: 44px; border-radius: var(--radius-sm);
    border: 1px solid var(--ophq-border); background: var(--ophq-surface);
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.05rem;
    padding: 0.25rem 0.2rem; cursor: pointer; overflow: hidden;
  }
  /* The filament colour is the card, exactly as in the machine's own UI. The
     label flips to dark text on light spools so it stays readable. */
  .slot[style*="--sc"] { background: var(--sc); border-color: color-mix(in srgb, var(--sc) 70%, #000); }
  .slot[style*="--sc"] .stype, .slot[style*="--sc"] .srem {
    color: color-mix(in srgb, var(--sc) 30%, #000);
    text-shadow: 0 1px 0 color-mix(in srgb, var(--sc) 65%, #fff);
  }
  .slot.dark[style*="--sc"] .stype, .slot.dark[style*="--sc"] .srem {
    color: color-mix(in srgb, var(--sc) 12%, #fff);
    text-shadow: 0 1px 0 color-mix(in srgb, var(--sc) 60%, #000);
  }
  .slot.dark[style*="--sc"] { border-color: color-mix(in srgb, var(--sc) 60%, var(--ophq-border)); }
  .slot.empty { background: var(--ophq-surface); border-style: dashed; cursor: default; opacity: 0.75; }
  .slot.empty .stype { color: var(--ophq-muted); }
  .slot.active { box-shadow: 0 0 0 2px var(--ophq-success); }
  .slot.picked { box-shadow: 0 0 0 2px var(--ophq-primary); }
  .slot:focus-visible { outline: 2px solid var(--ophq-primary); outline-offset: 2px; }
  .stype { font-size: 0.8rem; font-weight: 700; text-align: center; word-break: break-word; line-height: 1.15; }
  .srem { font-size: 0.7rem; opacity: 0.85; }
  .sname { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.64rem; line-height: 1.2; }
  .sactive { position: absolute; top: 3px; right: 4px; font-size: 0.6rem; color: var(--ophq-success); }

  .foot {
    display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;
    padding: 0.4rem 0.6rem; border-top: 1px solid var(--ophq-border-soft); background: var(--ophq-bg-2);
  }
  .sp { flex: 1; }
  .refill { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; color: var(--ophq-text-2); cursor: pointer; }
  .refill input { width: 16px; height: 16px; accent-color: var(--ophq-primary); }
  .cq { font-size: 0.85rem; color: var(--ophq-text-2); }

  .hot { padding: 0.9rem; display: flex; flex-direction: column; gap: 0.7rem; }
  .hrow { display: flex; align-items: center; gap: 0.7rem; flex-wrap: wrap; }
  .hcap { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ophq-muted); min-width: 7rem; }
  .hlist { display: flex; gap: 0.4rem; flex-wrap: wrap; }
  .hcard { display: inline-flex; align-items: baseline; gap: 0.4rem; padding: 0.3rem 0.6rem; border-radius: var(--radius-sm); background: var(--ophq-primary-dim); border: 1px solid var(--ophq-primary); color: var(--ophq-primary-2); font-size: 0.85rem; }
  .hcard b { color: var(--ophq-text); }
  .hside { font-size: 0.6rem; font-weight: 800; text-transform: uppercase; padding: 0.08rem 0.34rem; border-radius: 4px; background: var(--ophq-primary); color: var(--ah-on-accent); align-self: center; }
  .hmat { color: var(--ophq-primary-2); }
  .hslot { display: inline-flex; flex-direction: column; align-items: center; min-width: 3rem; padding: 0.35rem 0.45rem; border-radius: var(--radius-sm); background: var(--ophq-surface); border: 1px solid var(--ophq-border); }
  .hpos { font-size: 0.62rem; font-weight: 700; color: var(--ophq-muted); }
  .hdia { font-size: 0.92rem; font-weight: 700; color: var(--ophq-text); line-height: 1.1; }
  .hty { font-size: 0.64rem; color: var(--ophq-text-2); }
  .hnote { margin: 0.2rem 0 0; max-width: 62ch; }

  /* Rack printer (H3C): positions staggered over two rows as in OrcaSlicer,
     each spool's feed line dropping to its hotend on the bottom row. Same
     cards, colours and type as the unit view above. */
  .rackwrap { padding: 0.55rem 0.65rem 0.7rem; }
  .rackscroll { overflow-x: auto; }
  /* Two grid tracks per hotend: a spool spans four, so the two rows sit half a
     card apart and every feed line drops between its neighbours' cards. */
  .rack {
    display: grid; grid-template-rows: auto auto 1rem auto; column-gap: 0; row-gap: 0;
    padding-top: 1.1rem; min-width: calc((var(--n) + 1) * 2.3rem); max-width: calc((var(--n) + 1) * 4.4rem);
  }
  .rcell { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; position: relative; z-index: 1; padding: 0.2rem 0.12rem; }
  .rcell.indryer .slot { box-shadow: 0 0 0 2px var(--ophq-border); }
  .rnum {
    font-size: 0.66rem; font-weight: 700; min-width: 1.1rem; height: 1.1rem; border-radius: 999px;
    display: inline-flex; align-items: center; justify-content: center;
    background: var(--ophq-bg-2); border: 1px solid var(--ophq-border); color: var(--ophq-text-2);
  }
  .rext { font-size: 0.64rem; font-style: italic; color: var(--ophq-muted); }
  .dbox {
    position: relative; margin: -0.15rem -0.25rem; border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--ophq-primary) 7%, var(--ophq-bg-2)); border: 1px solid var(--ophq-border);
  }
  .dlabel { position: absolute; top: -1.15rem; left: 0.2rem; font-size: 0.74rem; color: var(--ophq-text-2); white-space: nowrap; }
  .rline { display: flex; justify-content: center; min-height: 0.8rem; }
  .rline::before { content: ''; width: 0; border-left: 2px dashed var(--ophq-border); }
  .rline.on::before {
    width: 3px; border: 0; border-radius: 2px; background: var(--lc, var(--ophq-text-2));
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ophq-border) 55%, transparent);
  }
  .rhot {
    display: flex; flex-direction: column; align-items: center; gap: 0.05rem; padding-top: 0.1rem;
    font-size: 0.78rem; color: var(--ophq-text);
  }
  .rhot b { font-size: 0.8rem; line-height: 1.1; }
  .rhot .hty { white-space: nowrap; }
  .rhot.taken .noz { box-shadow: 0 0 0 2px var(--ophq-primary); }
  .noz {
    position: relative; width: 12px; height: 16px; border-radius: 3px 3px 2px 2px;
    background: var(--nc, var(--ophq-surface)); border: 1px solid color-mix(in srgb, var(--nc, var(--ophq-border)) 60%, var(--ophq-text));
    margin-bottom: 5px;
  }
  .noz::after {
    content: ''; position: absolute; left: 50%; bottom: -6px; transform: translateX(-50%);
    border-left: 3px solid transparent; border-right: 3px solid transparent; border-top: 5px solid var(--ophq-text-2);
  }
  .noz.big { width: 14px; height: 20px; }

  .hgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(4.4rem, 1fr)); gap: 0.4rem; }
  .hrc .hdia, .hrc .hty { white-space: nowrap; }
  .hrc {
    display: flex; flex-direction: column; align-items: center; gap: 0.15rem; padding: 0.4rem 0.3rem 0.45rem;
    border-radius: var(--radius-sm); background: var(--ophq-surface); border: 1px solid var(--ophq-border);
  }
  .hrc.taken { border-color: var(--ophq-primary); background: var(--ophq-primary-dim); }
  .hrc .hpos { align-self: flex-start; }
  .htemp { font-size: 1rem; font-weight: 700; color: var(--ophq-text); line-height: 1.1; }
  .htemp small { font-size: 0.66rem; font-weight: 500; color: var(--ophq-muted); }
  .hrc.heating .htemp { color: var(--ophq-accent); }

  .tiny { font-size: 0.78rem; }
  .ok-msg { color: var(--ophq-success); font-size: 0.84rem; margin: 0; padding: 0.5rem 0.85rem; }
  .err { color: var(--ophq-danger); font-size: 0.84rem; margin: 0; padding: 0.5rem 0.85rem; }
</style>
