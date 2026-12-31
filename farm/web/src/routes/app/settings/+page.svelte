<script>
  // The settings of a farm that runs on its own. Inside a hub this address leads to the hub's Settings (+page.js), which
  // shows these same cards beside the hub's own.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '#lib/base.js';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api } from '#lib/api.js';
  import { can } from '#lib/rights.js';
  import { applyLocal } from '#lib/stores/appearance.js';
  import Locked from '#lib/components/Locked.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import NoNewJobs from '#lib/components/NoNewJobs.svelte';
  import PowerCircuits from '#lib/components/PowerCircuits.svelte';
  import FinishPhoto from '#lib/components/FinishPhoto.svelte';
  import ObicoSettings from '#lib/components/ObicoSettings.svelte';
  import PrinterNames from '#lib/components/PrinterNames.svelte';
  import Electricity from '#lib/components/Electricity.svelte';
  import SensorsPanel from '#lib/components/SensorsPanel.svelte';
  import Dashboards from '#lib/components/Dashboards.svelte';
  import NotificationSettings from '#lib/components/NotificationSettings.svelte';
  import DiscordBot from '#lib/components/DiscordBot.svelte';
  import BambuAccount from '#lib/components/BambuAccount.svelte';
  import OrcaCloudAccount from '#lib/components/OrcaCloudAccount.svelte';
  import IntegrationKeys from '#lib/components/IntegrationKeys.svelte';
  import AccessKeys from '#lib/components/AccessKeys.svelte';
  import ApiKeys from '#lib/components/ApiKeys.svelte';
  import LookAndFeel from '#lib/components/LookAndFeel.svelte';
  import SystemPanel from '#lib/components/SystemPanel.svelte';
  import FarmLogs from '#lib/components/FarmLogs.svelte';
  import CameraRelay from '#lib/components/CameraRelay.svelte';
  import BrandingEditor from '#lib/components/BrandingEditor.svelte';
  import FarmAccounts from '#lib/components/FarmAccounts.svelte';

  // [key, name, who sees the tab]
  const TABS = [['printing', 'Printing'], ['costs', 'Costs'], ['sensors', 'Sensors'], ['alerts', 'Alerts'],
    ['accounts', 'Accounts', 'owner'], ['keys', 'Keys'], ['look', 'Appearance', 'owner'], ['farm', 'This farm']];
  const OLD = { printers: 'printing', names: 'printing', system: 'farm', admin: 'farm', discord: 'alerts' };
  const asked = $derived(page.url.searchParams.get('tab') || '');
  const tabs = $derived(TABS.filter(([, , who]) => !who || $can[who]));
  const tab = $derived(tabs.find(([k]) => k === (OLD[asked] || asked))?.[0] || 'printing');

  let me = $state(null);
  let inst = $state(null);
  onMount(async () => {
    me = await api.me().catch(() => null);
    inst = await api.myInstance().catch(() => null);
  });
  const when = (s) => { const d = new Date(s); return !s || isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };
</script>

<PageTitle page="Settings" />

<PageHead title="Settings" description="How the farm works, and your account.">
  {#snippet actions()}
    <nav class="ah-seg" aria-label="Settings sections">
      {#each tabs as [k, l] (k)}<a href="{basePath}/app/settings?tab={k}" aria-current={tab === k ? 'page' : undefined}>{l}</a>{/each}
    </nav>
  {/snippet}
</PageHead>

{#if ['printing', 'costs', 'sensors', 'alerts', 'farm'].includes(tab)}
  <p class="ah-muted" data-lacks="control">The farm's settings are changed by people with the permission "Print farm: Control".</p>
{/if}
<div class="farm-parts">
  {#if tab === 'printing'}
    <Locked needs="control"><NoNewJobs /></Locked>
    {#if $can.owner}<PowerCircuits />{/if}
    <Locked needs="control"><FinishPhoto /><ObicoSettings /></Locked>
    {#if $can.owner}<PrinterNames />{/if}
  {:else if tab === 'costs'}
    <Locked needs="control"><Electricity /></Locked>
  {:else if tab === 'sensors'}
    <Locked needs="control"><SensorsPanel /></Locked>
    {#if $can.owner}<Dashboards />{/if}
  {:else if tab === 'alerts'}
    <Locked needs="control"><NotificationSettings /></Locked>
    {#if $can.owner}<DiscordBot />{/if}
  {:else if tab === 'accounts'}
    <BambuAccount /><OrcaCloudAccount />
  {:else if tab === 'keys'}
    <IntegrationKeys /><AccessKeys />
    {#if $can.owner}<ApiKeys />{/if}
  {:else if tab === 'look'}
    <LookAndFeel />
  {:else}
    <section class="ah-glass ah-card">
      <h2 class="ah-card-title">Your account</h2>
      <dl>
        <dt>Email</dt><dd>{me?.email ?? ''}</dd>
        <dt>Name</dt><dd>{me?.displayName ?? ''}</dd>
        {#if inst}<dt>Farm</dt><dd>{inst.subdomain}, {inst.status}{inst.createdAt ? `, since ${when(inst.createdAt)}` : ''}</dd>{/if}
      </dl>
      <a href={basePath.startsWith('/apps/') ? '/auth/logout' : basePath + '/logout'} class="btn btn-ghost btn-sm out" data-sveltekit-reload>Sign out</a>
    </section>
    <Locked needs="control"><SystemPanel /></Locked>
    {#if $can.owner}<BrandingEditor onsaved={applyLocal} /><CameraRelay /><FarmLogs /><FarmAccounts />{/if}
  {/if}
</div>

<style>
  nav { flex-wrap: wrap; }
  nav a { color: var(--ah-text-2); font-size: calc(13px * var(--ophq-text-scale, 1)); padding: 5px 12px; border-radius: var(--ah-radius-pill); text-decoration: none; }
  nav a[aria-current] { background: var(--ah-selected); color: var(--ah-text-on-selected); font-weight: 600; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 20px; margin: 0; }
  dt { color: var(--ah-text-3); }
  dd { margin: 0; }
  .out { align-self: flex-start; }
</style>
