<script>
  // Settings, Updates (docs/updates.md): the release train, automatic updates, and how the last update went. The
  // hub keeps the answers; the OpenPrintHQ installer reads them, does the work and says how it stands.
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import { commit } from '#lib/source.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  let u = $state(null);
  let lost = $state(false);      // the hub is away, as it is for a few minutes of an update
  let firstVersion = null;
  let timer;

  const st = $derived(u?.status || {});
  const run = $derived(u?.installer || lost ? st.update : null);
  const next = $derived(st.available);
  const chosen = $derived(u?.trains.find((t) => t.id === u.train));
  const mine = $derived(st.trains?.[u?.train]);
  const label = (id) => u.trains.find((t) => t.id === id)?.label ?? id;
  const version = $derived(st.running?.version || (commit ? `Build ${commit.slice(0, 7)}` : st.running ? 'Built by hand' : 'Unknown'));
  const printing = $derived(st.waiting?.code === 'UPDATE_PRINTING' ? st.waiting.detail : '');
  const stepAt = $derived(run ? Math.max(0, run.steps.findIndex((s) => s.status === 'running')) : 0);
  // The six steps share the bar evenly; installing says how far it is itself.
  const percent = $derived(run ? Math.round(((stepAt + (run.fraction ?? 0)) / run.steps.length) * 100) : 0);

  function when(iso) {
    if (!iso) return '';
    const t = new Date(iso), now = new Date();
    const time = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
    if (days === 0) return `today, ${time}`;
    if (days === 1) return `tomorrow, ${time}`;
    return `${t.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
  }

  async function load() {
    try {
      u = await api.get('/api/updates/v1');
      lost = false;
      const v = u.status?.running?.version ?? null;
      if (firstVersion === null) firstVersion = v;
      else if (v && v !== firstVersion && !u.status.update) location.reload();   // this page is the old version's
    } catch (e) { if (e.status !== 401 && u) lost = true; }
  }
  function beat() {
    clearTimeout(timer);
    timer = setTimeout(async () => { await load(); beat(); }, run || lost || u?.requested ? 4000 : 20000);
  }
  onMount(() => { load().then(beat); return () => clearTimeout(timer); });

  async function change(body, said) { try { u = await attempt(() => api.put('/api/updates/v1', body), said); beat(); } catch { load(); } }
  async function ask(kind) { try { u = await attempt(() => api.post(`/api/updates/v1/${kind}`), null); toast(kind === 'check' ? 'Checking for a new version' : 'Starting the update'); beat(); } catch {} }
  function install() {
    if (confirm(`Update to ${next.version}? Your hub is backed up first. It is away for a few minutes, and open desktop apps restart.`)) ask('install');
  }
  const RESULT = { installed: ['ok', 'Installed'], rolled_back: ['warn', 'Went back'], stopped: ['', 'Not started'], broken: ['bad', 'Needs you'] };
</script>

{#snippet button(text)}
  <button type="button" class="btn primary" disabled={!u.can_change || !!u.requested || !!printing} onclick={install}>{u.requested === 'install' ? 'Starting' : text}</button>
{/snippet}

{#if u}
<div class="ah-cols">
  <section class="ah-glass ah-card" id="version">
    <h2 class="ah-card-title">This hub's version</h2>
    <div class="ah-kv"><div>
        <div class="up-big" data-testid="version">{version}</div>
        {#if st.last?.result === 'installed'}<div class="ah-muted">Installed {when(st.last.at)}</div>{/if}
      </div><span class="chip live">{chosen.label}</span></div>

    {#if run || lost}
      <div class="ah-banner ah-banner--live up-run" role="status" data-testid="running">
        {#if run}
          <div><b>{run.state === 'restoring' ? `Going back to ${run.from || 'the version before'}` : `Updating to ${run.version}`}</b></div>
          <div>{#if run.state === 'restoring'}The new version did not work here, so the one before is being put back.{:else}Step {stepAt + 1} of {run.steps.length}: {run.steps[stepAt].title.toLowerCase()}{#if run.detail}. {run.detail}{/if}.{/if}</div>
          <div class="up-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent} aria-label="Update progress"><i style="width:{percent}%"></i></div>
        {/if}
        <div>{lost ? 'The hub is away for a moment.' : ''} This page reconnects by itself.</div>
      </div>
    {:else if !u.installer}
      <div class="ah-banner" role="status"><div><b>{u.status ? 'The OpenPrintHQ installer is not answering' : 'This hub is updated where it was installed'}</b>
        <div>{u.status ? 'Your hub works as before, but updates wait until the installer is back.' : 'Release trains and automatic updates need the OpenPrintHQ installer. Your choices are kept for when it is here.'}</div></div></div>
    {:else}
      {#if st.last?.result === 'broken'}
        <div class="ah-banner ah-banner--bad" role="alert"><div><b>The last update needs you</b><div>Going back to {st.last.from} did not finish. {st.last.error?.message || ''} Your backup from before the update is safe.</div></div></div>
      {/if}
      {#if next && st.failed_before}
        <div class="ah-banner" role="status"><div><b>{next.version} did not work here</b>
          <div>{st.last?.error?.message || 'It was tried and put back.'}{#if st.last?.error?.detail}<br /><span class="ah-mono up-detail">{st.last.error.detail}</span>{/if}<br />It is not tried again automatically.</div></div>
          <button type="button" class="btn" disabled={!u.can_change || !!u.requested} onclick={install}>Try again</button></div>
      {:else if next && st.waiting}
        <div class="ah-banner" role="status"><div><b>{next.version} is waiting</b>
          <div>{printing ? `${printing} ${printing.includes(',') ? 'are' : 'is'} printing. It installs once nothing is, during the early morning.` : `${st.waiting.message}`}</div></div>{@render button('Update now')}</div>
      {:else if next}
        <div class="ah-banner ah-banner--live" role="status" data-testid="ready"><div><b>{next.version} is ready</b>
          <div>Released on {chosen.label} {when(next.published_at)}. Most of the time goes to the backup; the hub itself is away for a few minutes.</div></div>{@render button('Update now')}</div>
      {:else if st.checked_at && !mine}
        <div class="ah-banner ah-banner--live" role="status"><div><b>{chosen.label} has no version yet</b>
          <div>Nothing changes on this hub. You stay on {version}, and the first {chosen.label.toLowerCase()} version that is newer is offered here.</div></div></div>
      {:else if mine && mine.number < st.running?.number}
        <div class="ah-banner ah-banner--live" role="status"><div><b>{chosen.label} is older than this hub</b>
          <div>{chosen.label} is at {mine.version}. Going back could damage your data, so the hub stays on {version} until {chosen.label} has something newer.</div></div></div>
      {:else if mine}
        <div class="panel up-pad"><div class="up-b">You have the newest {chosen.label.toLowerCase()} version</div></div>
      {/if}
      {#if st.refused && next}
        <div class="ah-banner" role="alert"><div><b>The update did not start</b><div>{st.refused.message}{#if st.refused.detail} {st.refused.detail}{/if}</div></div></div>
      {/if}
      {#if next?.changes?.length}
        <div class="panel up-pad"><div class="up-b">What changes</div><ul class="up-list">{#each next.changes.slice(0, 8) as line}<li>{line}</li>{/each}</ul></div>
      {/if}
    {/if}

    {#if u.installer}
      <div class="panel ah-kv up-pad"><div><div class="up-b">{st.checked_at ? `Last checked ${when(st.checked_at)}` : 'Not checked yet'}</div>
          <div class="ah-muted">{#if st.check_error}{st.check_error.message}{:else}Next check {when(st.next_check)}{/if}</div></div>
        <button type="button" class="btn sm" disabled={!u.can_change || !!u.requested || !!run} onclick={() => ask('check')}>{u.requested === 'check' ? 'Checking' : 'Check now'}</button></div>
    {/if}
    {#if st.last}
      {@const r = RESULT[st.last.result] || ['', st.last.result]}
      <div class="panel ah-kv up-pad" data-testid="last"><div><div class="up-b">Last update: {when(st.last.at)}</div>
          <div class="ah-muted">{st.last.result === 'installed' ? `From ${st.last.from || 'an earlier build'} to ${st.last.to}` : st.last.result === 'stopped' ? `${st.last.to} was not installed. ${st.last.error?.message || 'Automatic updates were turned off.'}` : `${st.last.to} was tried and ${st.last.from || 'the version before'} put back`}{st.last.automatic ? ', automatically' : ''}</div></div>
        <span class="chip {r[0]}">{r[1]}</span></div>
    {/if}
  </section>

  <div class="up-side">
    <section class="ah-glass ah-card" id="train">
      <h2 class="ah-card-title">Release train</h2>
      <p class="ah-muted" style="margin-top:-6px">Everyone's. Which versions this hub is offered.{u.can_change ? '' : ' Only the hub owner or an admin of the first team can change it.'}</p>
      <div class="up-side" style="gap:10px" role="radiogroup" aria-label="Release train">
        {#each u.trains as t (t.id)}
          <label class="panel ah-kv up-pad" style="cursor:pointer"><div><div class="up-b">{t.label}</div><div class="ah-muted">{t.summary}</div></div>
            <span class="ah-muted up-nowrap">{st.trains ? st.trains[t.id]?.version || (st.checked_at ? 'No version yet' : '') : ''}</span>
            <input type="radio" name="train" value={t.id} aria-label={t.label} checked={u.train === t.id} disabled={!u.can_change} onchange={() => change({ train: t.id }, `This hub is on ${label(t.id)}`)} /></label>
        {/each}
      </div>
    </section>
    <section class="ah-glass ah-card" id="automatic">
      <h2 class="ah-card-title">Automatic updates</h2>
      <div class="panel ah-kv up-pad"><div><div class="up-b">Install new versions automatically</div>
          <div class="ah-muted">{u.automatic ? 'New versions on your train install themselves in the early morning.' : 'While this is off, you are told when a version is ready and nothing installs until you press Update now.'}</div></div>
        <button class="toggle {u.automatic ? 'on' : ''}" role="switch" aria-checked={u.automatic} aria-label="Install new versions automatically" disabled={!u.can_change} onclick={() => change({ automatic: !u.automatic }, u.automatic ? 'Automatic updates are off' : 'Automatic updates are on')}></button></div>
      {#if u.automatic && u.installer && st.backups && !st.backups.set_up}
        <div class="ah-banner" role="status"><div><b>Backups are not set up</b><div>Automatic updates wait until they are. Set them up in the installer's settings, under Backups.</div></div><a class="btn sm" href="/manage/#backups" data-sveltekit-reload>Open</a></div>
      {/if}
      <dl class="panel up-pad up-facts">
        <dt>Checks</dt><dd>Every morning, after the night's builds are published and clear of the nightly backup.</dd>
        <dt>Installs</dt><dd>In the early morning, once no printer is printing and nobody has a desktop open. If that doesn't happen, it tries again the next morning.</dd>
        <dt>Protects</dt><dd>Makes a full backup first and checks every part afterward. If a check fails, the version before comes back.</dd>
        <dt>Turning off</dt><dd>Takes effect at once. An update already being installed finishes, or goes back, first.</dd>
      </dl>
    </section>
    {#if u.installer && u.opens_installer}
      <section class="ah-glass ah-card" id="machine">
        <h2 class="ah-card-title">The computer it runs on</h2>
        <div class="panel ah-kv up-pad"><div><div class="up-b">System updates, restart and backups</div>
            <div class="ah-muted">These are on the installer's own page, which opens for the hub's owners.</div></div>
          <a class="btn sm up-nowrap" href="/manage/" data-sveltekit-reload>Open the installer</a></div>
      </section>
    {/if}
  </div>
</div>
{/if}

<style>
  .up-big { font-size: calc(28px * var(--ophq-text-scale, 1)); line-height: 36px; font-weight: 500; }
  .up-b { font-weight: 600; }
  .up-pad { padding: 12px 16px; margin: 0; }
  .up-side { display: grid; gap: 14px; align-content: start; }
  .up-nowrap { white-space: nowrap; }
  .up-list { margin: 4px 0 0; padding-left: 18px; list-style: disc; }
  .up-run { display: grid; gap: 6px; }
  .up-detail { font-size: calc(12px * var(--ophq-text-scale, 1)); overflow-wrap: anywhere; }
  .up-bar { height: 6px; border-radius: 3px; background: var(--ah-track); overflow: hidden; }
  .up-bar i { display: block; height: 100%; border-radius: 3px; background: var(--ah-accent); transition: width 0.4s; }
  .up-facts { display: grid; grid-template-columns: 90px 1fr; gap: 6px 12px; font-size: calc(13px * var(--ophq-text-scale, 1)); line-height: 19px; }
  .up-facts dt { font-weight: 600; }
  .up-facts dd { margin: 0; color: var(--ah-text-2); }
  .ah-banner > :first-child { flex: 1; min-width: 0; }
</style>
