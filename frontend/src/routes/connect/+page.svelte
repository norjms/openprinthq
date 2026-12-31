<script>
  // Connect this computer (docs/desktop-app.md): the desktop app opened this page in the person's own browser. Allowing
  // it gives the app on that computer a key of its own, as the person signed in here.
  import { Mark } from 'openprinthq-ui';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api, comeBackTo } from '#lib/api.js';

  const ident = page.url.searchParams.get('request') || '';
  const own = `/connect?request=${encodeURIComponent(ident)}`;
  let info = $state(null);
  let err = $state('');
  let busy = $state(false);
  let done = $state('');        // allow | refuse

  onMount(async () => {
    comeBackTo(own);            // if the password is asked first
    try {
      info = await api.get(`/api/mobile/v1/desktop/signin/${encodeURIComponent(ident)}`);
      if (info.answer) done = info.answer;
    } catch (e) { err = e.message; }
  });
  async function answer(allow) {
    busy = true;
    try {
      await api.post(`/api/mobile/v1/desktop/signin/${encodeURIComponent(ident)}`, { allow });
      done = allow ? 'allow' : 'refuse';
    } catch (e) { if (!e.again) err = e.message; }
    busy = false;
  }
  const can = $derived(info ? [
    "Show this hub's pages, signed in as you",
    'See your printers, projects and files',
    ...(info.perms.includes('farm_queue') ? ['Save projects and send jobs to the queue'] : []),
    ...(info.perms.includes('farm_control') ? ['Pause, stop and control printers'] : [])
  ] : []);
</script>

<svelte:head><title>Connect this computer - OpenPrintHQ</title></svelte:head>

<div style="width:min(520px,100%)">
  <div class="flex items-center justify-center gap-[10px]" style="margin-bottom:18px"><span class="ah-sidebar__brand" style="padding:0"><Mark name="OpenPrintHQ" /></span></div>
  <section class="ah-glass ah-card" style="padding:28px;gap:16px">
    {#if err}
      <h1 class="ah-title" style="font-size:calc(30px * var(--ophq-text-scale, 1))">Can't connect this computer</h1>
      <p class="ah-secondary">{err}</p>
      <a class="btn" style="align-self:flex-start" href="/">Go to OpenPrintHQ</a>
    {:else if done === 'allow'}
      <h1 class="ah-title" style="font-size:calc(30px * var(--ophq-text-scale, 1))">{info.computer} is connected</h1>
      <p class="ah-secondary">Go back to OpenPrintHQ on that computer; it is signed in as {info.person}. You can close this page.</p>
    {:else if done === 'refuse'}
      <h1 class="ah-title" style="font-size:calc(30px * var(--ophq-text-scale, 1))">Not connected</h1>
      <p class="ah-secondary">{info.computer} got no access. You can close this page.</p>
    {:else if info}
      <h1 class="ah-title" style="font-size:calc(30px * var(--ophq-text-scale, 1))">Connect this computer?</h1>
      <div class="panel" style="padding:12px 14px"><b>{info.computer}</b><div class="ah-muted">OpenPrintHQ {info.version}{info.system ? `, ${info.system}` : ''}</div>
        {#if info.code_by}<div class="ah-muted">With a setup code from {info.code_by}</div>{/if}</div>
      <div><p class="ah-secondary">It will be signed in as <b>{info.person}</b>{info.team ? `, in ${info.team}` : ''}, and can:</p>
        <ul class="ah-secondary" style="margin:8px 0 0;padding-left:20px;list-style:disc">{#each can as c}<li>{c}</li>{/each}</ul></div>
      <p class="ah-muted">Only allow it if you just pressed sign in on that computer. It stays signed in until somebody disconnects it under Devices.</p>
      <div class="flex gap-2 justify-end"><button class="btn" disabled={busy} onclick={() => answer(false)}>Not now</button>
        <button class="btn primary" disabled={busy} onclick={() => answer(true)}>{busy ? 'Connecting...' : 'Allow'}</button></div>
    {:else}
      <p class="ah-muted">Looking up the computer...</p>
    {/if}
  </section>
</div>
