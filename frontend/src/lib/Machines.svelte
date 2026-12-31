<script>
  // The team's lasers and UV printers and what each is doing (docs/machines.md). It only looks: a machine is started at
  // the machine or in its maker's program.
  import { onMount } from 'svelte';
  import { api, ago, fmtTime } from '#lib/api.js';
  import { attempt, toast } from '#lib/toast.svelte.js';

  let list = $state(null), models = $state([]), canChange = $state(false), err = $state('');
  let adding = $state(false), busy = $state(false), pairing = $state(0);
  const blank = () => ({ model: 'p2s', name: '', host: '', email: '', password: '', region: 'us', code: '', step: null });
  let form = $state(blank());
  const kind = $derived(models.find((m) => m.id === form.model));
  let timer, gone = false;

  async function load() {
    clearTimeout(timer);
    try {
      const r = await api.get('/api/machines/v1');
      list = r.machines; models = r.models; canChange = r.can_change; err = '';
    } catch (e) { err = e.message || 'The hub did not answer.'; }
    // Look again while the page is in front.
    if (!gone) timer = setTimeout(() => (document.hidden ? null : load()), 15000);
  }
  onMount(() => {
    const back = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', back);
    load();
    return () => { gone = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  });

  async function add(e) {
    e.preventDefault();
    busy = true;
    try {
      const { email, password, region, code, step, ...rest } = form;
      const r = await attempt(() => api.post('/api/machines/v1', kind.by === 'account' ? { ...rest, email, password, region, code: code || null, step } : rest));
      if (r.needs_code) { form.step = r.step; form.code = ''; return; }
      toast(r.added.length === 1 ? `${r.added[0].name} is added` : `${r.added.length} machines are added`);
      adding = false; form = blank();
      load();
    } catch { /* attempt has said why */ } finally { busy = false; }
  }
  async function pair(m) {
    pairing = m.id;
    try { await attempt(() => api.post(`/api/machines/v1/${m.id}/pair`), `${m.name} is connected`); } catch { /* said */ } finally { pairing = 0; load(); }
  }
  async function rename(m) {
    const name = prompt('Name', m.name);
    if (!name?.trim() || name === m.name) return;
    try { await attempt(() => api.patch(`/api/machines/v1/${m.id}`, { name })); load(); } catch { /* said */ }
  }
  async function remove(m) {
    if (!confirm(`Remove ${m.name} from this hub? The machine itself stays as it is.`)) return;
    try { await attempt(() => api.del(`/api/machines/v1/${m.id}`), `${m.name} is removed`); load(); } catch { /* said */ }
  }
  const tone = { working: 'live', ready: 'warn', paused: 'warn', pairing: 'warn', done: 'ok', idle: 'ok', error: 'bad', signin: 'bad' };
  const word = { working: 'Working', ready: 'Waits', paused: 'Paused', pairing: 'Connect', done: 'Done', idle: 'Idle', error: 'Look at it', signin: 'Sign in', busy: 'Busy', updating: 'Updating', asleep: 'Asleep', offline: 'Off', unknown: 'Unknown' };
  const facts = (m) => [m.host, m.status.laser_w && m.status.laser_w.map((w) => `${w} W`).join(' and '), m.status.firmware && `Firmware ${m.status.firmware}`].filter(Boolean).join(' · ');
</script>

<section class="ah-glass ah-card" aria-labelledby="machines-title">
  <div class="top"><h2 class="ah-card-title" id="machines-title">Lasers and UV printers</h2>
    {#if canChange && list && !adding}<button class="btn" onclick={() => (adding = true)}>Add a machine</button>{/if}</div>

  {#if adding}
    <form class="panel add" onsubmit={add}>
      <label>Machine<select class="input" bind:value={form.model} disabled={busy}>{#each models as m}<option value={m.id}>{m.label}</option>{/each}</select></label>
      {#if kind?.by === 'address'}
        <label>Address<input class="input" bind:value={form.host} placeholder="Its address on your network" required disabled={busy} autocomplete="off" /></label>
        <label>Name<input class="input" bind:value={form.name} placeholder={kind.label} maxlength="120" disabled={busy} /></label>
        <p class="ah-muted wide">The machine shows its address in its Wi-Fi settings, and xTool Studio shows it too. The hub only reads what the machine is doing.</p>
      {:else if form.step}
        <label>Code<input class="input" bind:value={form.code} required inputmode="numeric" autocomplete="one-time-code" disabled={busy} /></label>
        <p class="ah-muted wide">eufyMake sent you a code. Type it here.</p>
      {:else}
        <label>Email<input class="input" type="email" bind:value={form.email} required autocomplete="off" disabled={busy} /></label>
        <label>Password<input class="input" type="password" bind:value={form.password} required autocomplete="off" disabled={busy} /></label>
        <label>Account region<select class="input" bind:value={form.region} disabled={busy}><option value="us">Americas, Australia, New Zealand</option><option value="eu">Europe and the rest</option></select></label>
        <p class="ah-muted wide">Your eufyMake account. The printer reports through its maker's service, so the hub signs in there once. The password goes to eufyMake and isn't kept; the hub keeps the printer's own key, locked.</p>
      {/if}
      <div class="wide acts"><button class="btn primary" disabled={busy}>{busy ? 'Looking for it' : form.step ? 'Continue' : 'Add'}</button>
        <button type="button" class="btn" onclick={() => { adding = false; form = blank(); }} disabled={busy}>Cancel</button></div>
    </form>
  {/if}

  {#if err}<p role="alert">{err}</p>
  {:else if !list}<p class="ah-muted">Asking the machines</p>
  {:else if !list.length}
    {#if !adding}<p class="ah-muted">See here what your xTool P2S, xTool F1 Ultra or eufyMake E1 is doing: whether it works, waits or is done, and the E1's inks. The hub only looks. It never starts, stops or moves a machine.</p>{/if}
  {:else}
    <div class="grid2">
      {#each list as m (m.id)}
        <article class="panel m" aria-label={m.name}>
          <div class="top"><div><b>{m.name}</b><div class="ah-muted small">{m.label}</div></div><span class="chip {tone[m.status.state] || ''}">{word[m.status.state] || 'Unknown'}</span></div>
          <div>{m.status.text}.{#if m.status.lid === 'open'}{' '}The lid is open.{/if}</div>
          {#if m.status.progress != null}
            <div class="bar" role="progressbar" aria-valuenow={m.status.progress} aria-valuemin="0" aria-valuemax="100" aria-label="Progress"><i style="width:{m.status.progress}%"></i></div>
          {/if}
          {#if m.status.elapsed_s != null || m.status.left_s != null}
            <div class="ah-secondary small">{[m.status.progress != null && `${Math.round(m.status.progress)}%`, m.status.elapsed_s && `${fmtTime(m.status.elapsed_s)} so far`, m.status.left_s && `${fmtTime(m.status.left_s)} left`].filter(Boolean).join(', ')}</div>
          {/if}
          {#if m.status.supplies}
            <div class="inks">
              {#each m.status.supplies as s}<div class="ink"><i style="background:{s.color}"></i><span>{s.label}</span><b>{s.missing ? 'None' : s.percent == null ? '?' : `${Math.round(s.percent)}%`}</b></div>{/each}
              {#if m.status.waste_full != null}<div class="ink"><i class="w"></i><span>Waste tank</span><b>{Math.round(m.status.waste_full)}% full</b></div>{/if}
            </div>
          {/if}
          <div class="ah-muted small">{facts(m)}{#if m.status.state === 'offline' && m.seen_at}{facts(m) ? ' · ' : ''}Last seen {ago(m.seen_at)}{/if}</div>
          {#if canChange}<div class="acts">
            {#if m.status.state === 'pairing'}<button class="btn primary" onclick={() => pair(m)} disabled={!!pairing}>{pairing === m.id ? 'Press the button on the machine now' : 'Connect'}</button>{/if}
            <button class="btn" onclick={() => rename(m)}>Rename</button><button class="btn" onclick={() => remove(m)}>Remove</button></div>{/if}
        </article>
      {/each}
    </div>
  {/if}
</section>

<style>
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .grid2 { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; margin-top: 12px; }
  .m { padding: 14px 16px; display: flex; flex-direction: column; gap: 9px; }
  .small { font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .add { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; padding: 14px 16px; margin: 12px 0; }
  .add label { display: flex; flex-direction: column; gap: 5px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .wide { grid-column: 1 / -1; margin: 0; }
  .acts { display: flex; gap: 8px; flex-wrap: wrap; }
  .m .acts { margin-top: auto; }
  .bar { height: 6px; border-radius: 99px; background: var(--ah-field-line); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--ah-accent, #8fd3ff); }
  .inks { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .ink { display: flex; align-items: center; gap: 7px; }
  .ink b { margin-left: auto; font-weight: 550; font-variant-numeric: tabular-nums; }
  .ink i { width: 11px; height: 11px; border-radius: 50%; border: 1px solid var(--ah-field-line); }
  .ink .w { background: repeating-linear-gradient(45deg, var(--ah-field-line) 0 2px, transparent 2px 4px); }
</style>
