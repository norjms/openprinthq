<script>
  import { base as basePath } from '#lib/base.js';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import { displayState } from '#lib/printerState.js';
  import { printerAlarms, errorOf } from '#lib/printerErrors.js';
  import CameraImg from '#lib/components/CameraImg.svelte';
  import PrinterStatus from '#lib/components/PrinterStatus.svelte';
  import { cameraPresence } from '#lib/printerCameras.svelte.js';
  import { prettyModel, printerLabel } from '#lib/models.js';
  import { markSeen, recentlyOnline } from '#lib/online.js';
  import RemovePrinterDialog from '#lib/components/RemovePrinterDialog.svelte';
  import PrinterTilesDialog from '#lib/components/PrinterTilesDialog.svelte';
  import SeveralPrintersDialog from '#lib/components/SeveralPrintersDialog.svelte';
  import { browserTiles, keepInBrowser, normalizeTiles, shownIn } from '#lib/printerTiles.js';
  import { appearance, saveAppearance } from '#lib/stores/appearance.js';
  import { jobOf } from '#lib/printerState.js';
  import { firmwareAnswer, firmwareSummary } from '#lib/firmware.js';
  import { canRemovePrinters, withoutPrinter } from '#lib/removePrinter.js';

  let loading = $state(true);
  let error = $state(null);
  let printers = $state([]);
  // Team mode: a member sees only the printers the owner gave them, and does not add printers.
  let me = $state(null);
  const member = $derived(!!me?.team && !me?.isOwner);
  const limited = $derived(member && me?.printerAccess !== 'all');
  // Remove a printer from the farm: the card's bin button opens a confirmation naming it.
  const mayRemove = $derived(canRemovePrinters(me));
  // What this person's tiles show. A member's choice stays in this browser: only owners keep an appearance.
  let ownTiles = $state(browserTiles());
  const tiles = $derived(member && ownTiles ? ownTiles : normalizeTiles($appearance.printerTiles));
  const has = $derived(new Set(shownIn(tiles.parts)));
  const panels = $derived(new Set(shownIn(tiles.panels)));
  let arranging = $state(false);
  let several = $state(false);
  async function saveTiles(t) {
    if (member) { keepInBrowser(t); ownTiles = normalizeTiles(t); }
    else await saveAppearance({ ...$appearance, printerTiles: t });
  }
  // What a tile's button could not do, on that tile until the next press.
  let failed = $state({});
  const say = (p, e, what) => { failed = { ...failed, [p.id]: e ? (e.message || what) : '' }; };
  async function toggleLight(p) {
    acting = { ...acting, [`${p.id}:light`]: true }; say(p);
    try { await api.chamberLight(p.id, !p.live?.chamber_light); await load(false); }
    catch (e) { say(p, e, 'The light could not be switched.'); }
    finally { acting = { ...acting, [`${p.id}:light`]: false }; }
  }
  const lineOf = (p) => { const j = jobOf(p.live); return [j.eta && `${j.eta} left`, p.live?.total_layers ? `layer ${p.live.layer_num ?? 0} of ${p.live.total_layers}` : ''].filter(Boolean).join(', '); };
  let removing = $state(null);
  function afterRemoved(p) { printers = withoutPrinter(printers, p?.id); removing = null; }
  let timer = null;
  // Camera thumbnails: a slow 60s snapshot poll (bump camTick) keeps resource
  // use low, independent of the 5s status poll. CameraImg shows the cached last
  // frame instantly on load, then swaps in the live one.
  let camTick = $state(0);
  let camTimer = null;
  // What each printer reports as wrong, in words; read again every 15 s.
  let alarms = $state({});
  async function loadAlarms() { alarms = await printerAlarms(basePath); }
  const wrong = (p) => (p.live?.connected ? errorOf(p.live.state, alarms[p.id]) : null);

  function base(data) {
    const arr = Array.isArray(data) ? data : (data?.printers || data?.items || data?.results || []);
    return arr.map((p) => ({
      id: p.id ?? p.printer_id ?? p.serial ?? p.name,
      name: p.name ?? p.friendly_name ?? p.model ?? 'Printer',
      model: p.model ?? p.printer_type ?? p.type ?? '',
      vendor: p.connection_type ?? p.vendor ?? p.brand ?? '',
      notes: p.notes ?? '',
      out: p.out_of_service ? (p.out_of_service_reason || '') : null,   // why it is out of service; null: it isn't
      controls: p.controls ?? null
    }));
  }

  async function load(initial = true) {
    if (initial) { loading = true; error = null; }
    try {
      const list = base(await api.printers());
      // Live state comes from the per-printer status endpoint, not the list.
      const live = await Promise.all(list.map((p) => api.printerStatus(p.id).catch(() => null)));
      printers = list.map((p, i) => ({ ...p, live: live[i] }));
      // Remember the last time each printer reported connected (drives hysteresis).
      printers.forEach((p) => markSeen(p.id, p.live?.connected));
      error = null;
    } catch (e) {
      error = e.status === 409 ? 'no-instance' : (e.message || 'engine unreachable');
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    load(true);
    loadAlarms();
    const alarmTimer = setInterval(loadAlarms, 15000);
    api.me().then((m) => { me = m; }).catch(() => {});
    timer = setInterval(() => { load(false); }, 5000);
    // Camera snapshots refresh on a slow 60s cadence (independent of the 5s
    // status poll) to keep resource use low. CameraImg keeps the last frame.
    // Which printers have a camera is read again with them, so one added elsewhere shows up on its own.
    cameraPresence.load();
    camTimer = setInterval(() => { camTick++; cameraPresence.load(); }, 60000);
    return () => { clearInterval(timer); clearInterval(camTimer); clearInterval(alarmTimer); };
  });

  function statusOf(p) {
    if (!p.live) return 'unknown';
    if (!p.live.connected) return 'offline';
    return (p.live.state || 'idle').toString().toLowerCase();
  }
  // Card status chip: an idle printer with a clear plate reads "ready" (not the
  // last job's failed/finished). After a print it prompts to clear the plate.
  function dispOf(p) {
    const l = p.live;
    // Online with hysteresis first: a momentary connected=false (MQTT flap) still
    // reads online if the printer was connected within the grace window; a cached
    // last-online makes a fresh reload show the true state instead of "offline".
    const online = l ? (l.connected || recentlyOnline(p.id)) : recentlyOnline(p.id);
    if (!l && !online) return { label: 'Checking', tone: '' };
    if (!online) return { label: 'Offline', tone: 'danger' };
    const s = (l?.state || '').toString().toLowerCase();
    if (/run|print/.test(s)) return { label: 'Printing', tone: 'live' };
    if (/pause/.test(s)) return { label: 'Paused', tone: 'warn' };
    if (l?.awaiting_plate_clear) return { label: 'Clear plate', tone: 'warn', clear: true };
    return { label: 'Ready', tone: 'ok' };
  }
  // ---- per-card print controls ----
  let acting = $state({});        // `${id}:${key}` -> true (in-flight)
  let confirmStop = $state({});   // id -> true (awaiting stop confirmation)
  async function pAction(p, action, key) {
    acting = { ...acting, [`${p.id}:${key}`]: true }; say(p);
    try {
      await api.printerAction(p.id, action);
      await api.printerAction(p.id, 'refresh-status').catch(() => {});
      await load(false);
    } catch (e) { say(p, e, 'The printer did not do it.'); }
    finally {
      acting = { ...acting, [`${p.id}:${key}`]: false };
      confirmStop = { ...confirmStop, [p.id]: false };
    }
  }
  const resumePrint = (p) => pAction(p, 'print/resume', 'start');
  const pausePrint = (p) => pAction(p, 'print/pause', 'pause');
  const stopPrint = (p) => pAction(p, 'print/stop', 'stop');
  const askStop = (p) => (confirmStop = { ...confirmStop, [p.id]: true });
  const cancelStop = (p) => (confirmStop = { ...confirmStop, [p.id]: false });

  let clearing = $state({});
  async function clearPlate(p, e) {
    e.preventDefault(); e.stopPropagation();
    clearing = { ...clearing, [p.id]: true }; say(p);
    try { await api.clearPlate(p.id); await load(false); }
    catch (err) { say(p, err, 'The plate could not be marked as clear.'); }
    finally { clearing = { ...clearing, [p.id]: false }; }
  }
  function tone(s) {
    if (/run|print/.test(s)) return 'primary';
    if (/pause/.test(s)) return 'accent';
    if (/idle|ready|online/.test(s)) return 'ok';
    if (/finish|done|complete/.test(s)) return 'ok';
    if (/error|offline|fault|fail/.test(s)) return 'danger';
    return '';
  }
  const t1 = (v) => (v == null ? null : Math.round(Number(v)));

  // ---- status filter ----
  let view = $state('all');
  const VIEWS = [['all', 'All'], ['printing', 'Printing'], ['ready', 'Ready'], ['attention', 'Needs you'], ['offline', 'Offline']];
  function matches(p) {
    const k = displayState(p.id, p.live).key;
    if (view === 'all') return true;
    if (view === 'attention') return !!wrong(p) || ['paused', 'error', 'clear'].includes(k);
    return k === view;
  }
  const shown = $derived(printers.filter(matches));

  // ---- fleet firmware ----
  let fw = $state(null);          // { updates:[...], updates_available }
  let fwLoading = $state(false);
  let fwErr = $state(null);
  async function checkFirmware() {
    fwLoading = true; fwErr = null;
    try { fw = await api.firmwareUpdates(); }
    catch (e) { fwErr = e.message || 'The firmware check failed.'; }
    finally { fwLoading = false; }
  }
  // Why a button on a card is gray right now.
  const OFF = 'The printer is offline';
  const pausedWhy = (p) => (!p.live?.connected ? OFF : /pause/i.test(p.live?.state || '') ? '' : 'No print is paused');
  const idleWhy = (p) => (!p.live?.connected ? OFF : /run|print|pause/i.test(p.live?.state || '') ? '' : 'Nothing is printing');
</script>

<PageTitle page="Printers" />

{#snippet addButton(label)}
  {#if member}
  {:else}
    <a class="btn btn-primary" href="{basePath}/app/printers/add"><Icon name="plus" size={16} />{label}</a>
  {/if}
{/snippet}

<PageHead title="Printers" description="Bambu Lab, Creality, Prusa, Snapmaker and Voron: one fleet.">
  {#snippet actions()}
    {#if printers.length}
      <div class="ah-seg" role="group" aria-label="Show printers">
        {#each VIEWS as [v, label] (v)}
          <button type="button" aria-pressed={view === v} onclick={() => (view = v)}>{label}</button>
        {/each}
      </div>
    {/if}
    {#if printers.length}
      <button data-needs="control" class="btn btn-ghost" onclick={() => (several = true)}>Several printers</button>
      <button class="btn btn-ghost" onclick={() => (arranging = true)}><Icon name="grid" size={16} />Tiles</button>
    {/if}
    <button class="btn" onclick={() => load(false)}><Icon name="refresh" size={16} />Refresh</button>
    <a class="btn btn-ghost" href="{basePath}/app/printers/groups">Groups</a>
    {@render addButton('Add printer')}
  {/snippet}
</PageHead>

{#if limited && !loading && printers.length > 0}
  <p class="muted">You see the printers the owner gave you. Ask the owner for access to more printers.</p>
{/if}

{#if loading}
  <div class="card card-pad muted">Connecting to your engine</div>
{:else if error === 'no-instance'}
  <div class="card card-pad">
    <h3>No instance yet</h3>
    <p class="muted">Provision your instance from the <a href="{basePath}/app">overview</a> to start adding printers.</p>
  </div>
{:else if error}
  <EngineError {error} onretry={() => load()} />
{:else if printers.length === 0 && member}
  <div class="card card-pad empty">
    <span class="empty-ic"><Icon name="printer" size={28} /></span>
    <h3>No printers to show</h3>
    <p class="muted">{limited ? 'The printers an owner picks for you on the People page show here.' : 'The farm has no printers yet. An owner adds them.'}</p>
  </div>
{:else if printers.length === 0}
    <div class="card card-pad empty">
      <span class="empty-ic"><Icon name="printer" size={28} /></span>
      <h3>No printers yet</h3>
      <p class="muted">Your engine is live and ready. Add your first printer: Bambu, Klipper (Mainsail or Fluidd), Prusa, Snapmaker and more work out of the box.</p>
      {@render addButton('Add your first printer')}
    </div>
{:else}
  {let side = $derived(panels.has('firmware'))}
  <div class="pg fill" class:wide={!side}>
    <section class="card grid-card" aria-label="Printer grid">
      <div class="printers" class:one={tiles.across === 1}>
        {#each shown as p (p.id)}
          {@const st = statusOf(p)}
          {@const d = wrong(p) && !dispOf(p).clear ? { label: 'Error', tone: 'danger' } : dispOf(p)}
          <article class="printer" aria-label={p.name}>
            <div class="p-top">
              <a class="cardlink" href="{basePath}/app/printers/{p.id}"><h3>{p.name}</h3></a>
              {#if d.clear}
                <button data-needs="control" class="chip warn clearchip" onclick={(e) => clearPlate(p, e)} disabled={clearing[p.id]}>
                  {clearing[p.id] ? 'Clearing' : 'Clear plate'}
                </button>
                <span class="chip warn" data-lacks="control">{d.label}</span>
              {:else}
                <PrinterStatus id={p.id} name={p.name} live={p.live} alerts={alarms[p.id] || []} onchange={async () => { await load(false); await loadAlarms(); }} />
              {/if}
            </div>
            <a class="cardlink body" href="{basePath}/app/printers/{p.id}">
              {#if has.has('model')}<div class="meta">{printerLabel(p.vendor, p.model)}</div>{/if}
              {#if p.out != null}<div class="wrong" data-testid="out-of-service" title={p.out}><Icon name="wrench" size={14} /><span>Out of service{p.out ? `: ${p.out}` : ', it gets no new jobs'}</span></div>{/if}
              {#if wrong(p)}<div class="wrong" title={[wrong(p).title, wrong(p).more].filter(Boolean).join('. ')}><Icon name="alert" size={14} /><span>{wrong(p).title}</span></div>{/if}
              {#if has.has('note') && p.notes}<div class="note" title={p.notes}>{p.notes}</div>{/if}
              {#if p.live?.connected || recentlyOnline(p.id)}
                {#if has.has('picture')}
                <div class="cam">
                  {#if cameraPresence.has(p.id) === false}
                    <span class="nocam muted">No camera</span>
                  {:else}
                    {@const camera = cameraPresence.current(p.id)}
                    {@const show = cameraPresence.show(p.id)}
                    {#key `${show} ${camera?.stream_name}`}
                      <CameraImg printerId={p.id} {camera} hold={!show} tick={camTick} alt={`${p.name || 'Printer'} camera`} mode="fill" />
                    {/key}
                  {/if}
                  {#if /run|print/.test(st) && p.live.progress != null}
                    <span class="cam-prog">{Math.round(p.live.progress)}%</span>
                  {/if}
                </div>
                {/if}
                {#if has.has('job') && /run|print|pause/.test(st)}
                  <div class="job"><span class="jn" title={jobOf(p.live).name}>{jobOf(p.live).name}</span><span class="muted">{lineOf(p)}</span></div>
                {/if}
              {:else}
                <div class="offhint muted">Offline. Open it to look for it on the network in case its address changed.</div>
              {/if}
              {#if has.has('progress')}
              <div class="ah-progress" class:ah-progress--attention={/pause/.test(st)} role="progressbar" aria-label="{p.name} progress"
                   aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(p.live?.progress || 0)}>
                <i style="width:{/run|print|pause/.test(st) ? Math.min(100, Math.max(0, p.live?.progress || 0)) : 0}%"></i>
              </div>
              {/if}
            </a>

            {#if failed[p.id]}<p class="err" role="alert" data-testid="tile-error">{failed[p.id]}</p>{/if}
            {#if confirmStop[p.id]}
              <div class="cardbtns confirm">
                <span class="cf-q">Stop the print?</span>
                <button class="btn btn-danger btn-sm" onclick={() => stopPrint(p)} disabled={acting[`${p.id}:stop`]}>
                  {acting[`${p.id}:stop`] ? 'Stopping' : 'Stop print'}
                </button>
                <button class="btn btn-sm" onclick={() => cancelStop(p)} disabled={acting[`${p.id}:stop`]}>Cancel</button>
              </div>
            {:else if shownIn(tiles.buttons).length}
              <div class="cardbtns">
                {#each shownIn(tiles.buttons) as b (b)}
                  {#if b === 'resume'}
                    <button data-needs="control" class="cbtn" data-tip={pausedWhy(p) || 'Resume the print'} aria-label="Resume print"
                            onclick={() => resumePrint(p)} disabled={!!pausedWhy(p) || acting[`${p.id}:start`]}><Icon name="play" size={16} /></button>
                  {:else if b === 'pause'}
                    <button data-needs="control" class="cbtn" data-tip={idleWhy(p) || 'Pause printer'} aria-label="Pause printer"
                            onclick={() => pausePrint(p)} disabled={!!idleWhy(p) || acting[`${p.id}:pause`]}><Icon name="pause" size={16} /></button>
                  {:else if b === 'stop'}
                    <button data-needs="control" class="cbtn danger" data-tip={idleWhy(p) || 'Stop print (asks first)'} aria-label="Stop print"
                            onclick={() => askStop(p)} disabled={!!idleWhy(p)}><Icon name="stop" size={16} /></button>
                  {:else if b === 'light' && (p.vendor === 'bambu' || p.live?.chamber_light != null)}
                    <button data-needs="control" class="cbtn" class:on={!!p.live?.chamber_light} aria-pressed={!!p.live?.chamber_light} aria-label="Light on {p.name}"
                            data-tip={!p.live?.connected ? OFF : p.live?.chamber_light ? 'Turn the light off' : 'Turn the light on'}
                            onclick={() => toggleLight(p)} disabled={!p.live?.connected || acting[`${p.id}:light`]}><Icon name="light" size={16} /></button>
                  {:else if b === 'queue'}
                    <a class="cbtn" href="{basePath}/app/queue?printer={p.id}" data-tip="Open this printer's queue" aria-label="Open print queue"><Icon name="list-queue" size={16} /></a>
                  {:else if b === 'camera' && cameraPresence.has(p.id) !== false}
                    <button class="cbtn" data-tip="Open the camera full screen in a new tab" aria-label="Open the camera full screen in a new tab"
                            onclick={() => window.open(`${basePath}/app/printers/${p.id}/camera`, '_blank')}><Icon name="expand" size={16} /></button>
                  {:else if b === 'remove' && mayRemove}
                    <button class="cbtn danger" data-tip="Remove from the farm (asks first)" aria-label="Remove {p.name}"
                            data-testid="remove-printer" onclick={() => (removing = p)}><Icon name="trash" size={16} /></button>
                  {/if}
                {/each}
              </div>
            {/if}
          </article>
        {:else}
          <p class="muted none">No printers match. Pick another status.</p>
        {/each}
      </div>
    </section>

    {#if side}
    <aside class="side" aria-label="Widgets">
      {#if panels.has('firmware')}
      <section class="card card-pad widget fw" aria-label="Firmware">
        <div class="w-head">
          <span class="w-ic"><Icon name="download" /></span>
          <div>
            <h2 class="ah-widget-title">Firmware</h2>
            <div class="ah-muted">{fw ? firmwareSummary(fw.updates || []) : 'Is there anything newer for your printers?'}</div>
          </div>
          <button class="btn btn-sm w-act" onclick={checkFirmware} disabled={fwLoading}>{fwLoading ? 'Checking' : (fw ? 'Check again' : 'Check firmware')}</button>
        </div>
        {#if fwErr}<p class="err">{fwErr}</p>{/if}
        {#if fw?.updates?.length}
          <div class="fwlist">
            {#each fw.updates as u (u.printer_id)}
              {@const a = firmwareAnswer(u)}
              <div class="fwrow">
                <span class="fwn">{u.printer_name}{#if u.model}<span class="muted">, {prettyModel(u.model)}</span>{/if}</span>
                <span class="mono muted fwcur">{u.current_version || 'Unknown'}</span>
                <span class="fwto"><span class="chip {a.tone}" title={u.latest_version || ''}>{a.label}</span>
                  {#if a.file}<a href={a.file} target="_blank" rel="noopener noreferrer">Get the file</a>{/if}</span>
                {#if a.note}<span class="muted tiny fwnote">{a.note}</span>{/if}
              </div>
            {/each}
          </div>
          <p class="muted tiny">Bambu Lab's and Prusa's own lists, paxx12's for the Snapmaker U1, and Moonraker's or OctoPrint's updater for the others. Nothing is installed from here. Apply updates from the printer's own screen or Mainsail. For a Prusa printer, copy the file to a USB stick, put it in the printer and restart it.</p>
        {:else if fw}
          <p class="muted">No printers to check.</p>
        {:else}
          <p class="muted">See the firmware on every printer and any update waiting for it.</p>
        {/if}
      </section>
      {/if}
    </aside>
    {/if}
  </div>
{/if}

{#if arranging}<PrinterTilesDialog {tiles} onsave={saveTiles} onclose={() => (arranging = false)} />{/if}
{#if several}<SeveralPrintersDialog {printers} onclose={() => (several = false)} />{/if}

{#if removing}
  <RemovePrinterDialog printer={removing} onclose={() => (removing = null)} onremoved={afterRemoved} />
{/if}

<style>
  .wrong { display: flex; gap: 6px; align-items: flex-start; font-size: calc(13px * var(--ophq-text-scale, 1)); line-height: 1.35; color: var(--ah-chip-bad-text, var(--danger)); }
  .wrong span { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .pg { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 0.6fr); gap: 14px; flex: 1; min-height: 0; }
  .grid-card { padding: 14px; min-height: 0; overflow: auto; }
  .printers { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  .printer { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: var(--ah-radius-choice); background: var(--ah-panel); border: 1px solid var(--ah-panel-line); min-width: 0; }
  .printer:hover { border-color: rgba(255, 255, 255, 0.28); }
  .p-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .printer h3 { margin: 0; font-size: calc(15px * var(--ophq-text-scale, 1)); }
  .meta { color: var(--ah-text-3); font-size: calc(12px * var(--ophq-text-scale, 1)); margin-bottom: 8px; }
  .cardlink { color: var(--ah-text); text-decoration: none; min-width: 0; }
  .cardlink.body { display: flex; flex-direction: column; gap: 8px; }
  .cam { position: relative; aspect-ratio: 16 / 10; border-radius: 14px; overflow: hidden; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); }
  .nocam { position: absolute; inset: 0; display: grid; place-items: center; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .cam-prog { position: absolute; bottom: 8px; right: 8px; font-size: calc(12px * var(--ophq-text-scale, 1)); padding: 1px 8px; border-radius: 999px; background: rgba(20, 30, 38, 0.6); color: var(--ah-text); }
  .offhint { font-size: calc(12px * var(--ophq-text-scale, 1)); line-height: 1.45; min-height: 60px; }
  .cardbtns { display: flex; gap: 6px; padding-top: 8px; border-top: 1px solid var(--ah-row-line); }
  .cbtn { flex: 1; min-width: 0; padding: 0; display: inline-flex; align-items: center; justify-content: center; height: 34px; background: var(--ah-glass); border: 1px solid var(--ah-field-line); color: var(--ah-text); border-radius: var(--ah-radius-btn-sm); cursor: pointer; text-decoration: none; }
  .cbtn:hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.4); color: var(--ah-text); }
  .cbtn.danger { color: var(--ah-chip-bad-text); }
  .cbtn:disabled { opacity: 0.4; cursor: default; }
  .cardbtns.confirm { align-items: center; }
  .cf-q { flex: 1; font-size: calc(13px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); }
  .clearchip { cursor: pointer; font: inherit; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .clearchip:disabled { opacity: 0.6; cursor: default; }
  .none { grid-column: 1 / -1; }

  .side { display: flex; flex-direction: column; gap: 14px; min-height: 0; overflow: auto; }
  .widget { display: flex; flex-direction: column; gap: 10px; margin: 0; }
  .w-head { display: flex; align-items: center; gap: 10px; }
  .w-head > div { flex: 1; min-width: 0; }
  .w-ic { width: 36px; height: 36px; flex: none; border-radius: 12px; background: var(--ah-chip-live-bg); display: grid; place-items: center; color: var(--ah-accent); }
  .fwlist { display: flex; flex-direction: column; }
  .fwnote { grid-column: 1 / -1; margin-top: -6px; }
  .fwto { display: grid; gap: 4px; justify-items: end; font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .fwrow { display: grid; grid-template-columns: 1fr auto auto; gap: 10px; align-items: center; padding: 7px 0; border-top: 1px solid var(--ah-row-line); font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .fw p { margin: 0; }
  .tiny { font-size: calc(12px * var(--ophq-text-scale, 1)); }
  .err { color: var(--ophq-danger); }
  .empty { text-align: center; padding: 40px; display: flex; flex-direction: column; align-items: center; }
  .empty-ic { width: 56px; height: 56px; border-radius: 16px; background: var(--ah-chip-live-bg); color: var(--ah-accent); display: grid; place-items: center; margin-bottom: 10px; }
  .empty p { max-width: 48ch; margin: 8px auto 18px; }
  .pg.wide { grid-template-columns: minmax(0, 1fr); }
  .note { font-size: calc(13px * var(--ophq-text-scale, 1)); line-height: 1.4; color: var(--ah-text-2); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .job { display: flex; flex-direction: column; font-size: calc(13px * var(--ophq-text-scale, 1)); min-width: 0; }
  .jn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cbtn.on { background: var(--ah-accent); color: var(--ah-on-accent); }
  @media (max-width: 1099px) { .pg, .pg.wide { grid-template-columns: minmax(0, 1fr); } .grid-card, .side { overflow: visible; } }
  /* A phone: two tiles side by side, or one when the person picked that. */
  @media (max-width: 640px) {
    .grid-card { padding: 8px; }
    .printers { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .printers.one { grid-template-columns: minmax(0, 1fr); }
    .printers:not(.one) .printer { padding: 8px; }
    .printers:not(.one) .p-top { flex-direction: column; align-items: flex-start; gap: 4px; }
    .printers:not(.one) .cardbtns { flex-wrap: wrap; }
    .printers:not(.one) .cbtn { flex: 1 0 28%; }
    .printers:not(.one) .cardbtns.confirm .cf-q { flex-basis: 100%; }
  }
</style>
