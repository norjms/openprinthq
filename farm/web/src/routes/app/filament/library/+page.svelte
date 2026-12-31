<script>
  // The filaments the hub knows: added here once, they are on the printers' screens and in the slicer.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { base as basePath } from '#lib/base.js';
  import { settingsLink } from '#lib/settingsHome.js';
  import { onMount, onDestroy } from 'svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import { api } from '#lib/api.js';
  import EngineError from '#lib/components/EngineError.svelte';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import PageTitle from '#lib/components/PageTitle.svelte';
  import PageHead from '#lib/components/PageHead.svelte';
  import FilamentTabs from '#lib/components/FilamentTabs.svelte';
  import FilamentEditor from '#lib/components/FilamentEditor.svelte';
  import FilamentImport from '#lib/components/FilamentImport.svelte';
  import { newForm, onScreens, matches, short, fullName, ownCount } from '#lib/filaments.js';

  let info = $state(null), error = $state(null);
  let q = $state('');
  let edit = $state(null);        // { form, saved }
  let importing = $state(false);
  let gone = $state(null), goneBusy = $state(false);
  let toast = $state(null), timer, again;

  async function load(quiet = false) {
    if (!quiet) error = null;
    try { info = await api.filaments(); follow(); }
    catch (e) { if (!quiet) error = e.status === 409 ? 'no-instance' : (e.message || 'The farm did not answer.'); }
  }
  // While something is on its way to Bambu Lab the page looks again.
  function follow() {
    clearTimeout(again);
    if (info?.filaments.some((f) => onScreens(f, bambu, info.bambu.signed_in).text === 'Sending')) again = setTimeout(() => load(true), 3000);
  }
  onMount(() => { load(); });
  onDestroy(() => { clearTimeout(again); clearTimeout(timer); });
  const bambu = $derived((info?.printers || []).filter((p) => p.bambu).map((p) => p.model));
  const shown = $derived((info?.filaments || []).filter((f) => matches(f, q)));
  const say = (text, kind = 'ok') => { toast = { text, kind }; clearTimeout(timer); timer = setTimeout(() => (toast = null), 7000); };

  const open = (f) => { edit = { form: newForm(f), saved: f }; };
  async function saved(f) {
    const isNew = !edit.form.id;
    edit = null;
    await load(true);
    say(`${fullName(f.vendor, f.name)} is ${isNew ? 'added' : 'saved'}.${f.to_bambu && bambu.length && info.bambu.signed_in ? ' It is on its way to your Bambu account.' : ''}`);
  }
  async function remove() {
    goneBusy = true;
    try { await api.deleteFilament(gone.id); say(`${fullName(gone.vendor, gone.name)} is deleted.`); gone = null; edit = null; await load(true); }
    catch (e) { say(e.message || 'It could not be deleted.', 'err'); gone = null; }
    finally { goneBusy = false; }
  }
  async function retry() {
    try { await api.sendFilaments(); say('Sending again.'); await load(true); } catch (e) { say(e.message || 'That did not work.', 'err'); }
  }
  const val = (f, k, unit) => (f.settings[k] ? `${f.settings[k]}${unit}` : '');
  const stuck = $derived((info?.filaments || []).flatMap((f) => Object.entries(f.bambu || {}).filter(([, r]) => r.state === 'failed').map(([m, r]) => ({ f, m, r }))));
</script>

<PageTitle page="Filaments" />

<PageHead title={edit ? (edit.form.id ? fullName(edit.saved.vendor, edit.saved.name) : 'New filament') : 'Filament'}>
  {#snippet actions()}
    {#if edit}<button class="btn" onclick={() => (edit = null)}><Icon name="back" size={16} />All filaments</button>
    {:else if info}
      <button data-needs="control" class="btn" onclick={() => (importing = true)}><Icon name="upload" size={16} />Import</button>
      <button data-needs="control" class="btn btn-primary" onclick={() => { edit = { form: newForm(), saved: null }; }}><Icon name="plus" size={16} />New filament</button>
    {/if}
  {/snippet}
  {edit ? 'Print settings once, for every printer and the slicer.' : 'What your printers and slicer know. Add one here and it is on the printer screens and in the desktop app.'}
</PageHead>

{#if !edit}<FilamentTabs at="library" />{/if}
{#if toast}<div class="toast {toast.kind}" role="status">{toast.text}</div>{/if}

{#if error === 'no-instance'}
  <div class="card card-pad"><p class="muted">Set up your farm from the <a href="{basePath}/app">overview</a> first.</p></div>
{:else if error}
  <EngineError {error} onretry={load} />
{:else if !info}
  <div class="card card-pad muted">Loading filaments</div>
{:else if edit}
  {#key edit}<FilamentEditor {info} start={edit.form} saved={edit.saved} onsaved={saved} onclose={() => (edit = null)} ondelete={edit.form.id ? () => (gone = edit.saved) : null} />{/key}
{:else}
  {#if bambu.length && !info.bambu.signed_in}
    <div class="note warn">Filaments reach printer screens through your Bambu account, and the farm is signed out of it. <a href={settingsLink(basePath, 'accounts', 'bambu')}>Sign in under Settings</a>.</div>
  {:else if stuck.length}
    <div class="note warn"><span>{fullName(stuck[0].f.vendor, stuck[0].f.name)} is not on the {short(stuck[0].m)} yet. {stuck[0].r.text}</span><button data-needs="control" class="btn btn-sm" onclick={retry}>Send again</button></div>
  {/if}
  {#if !info.filaments.length}
    <div class="card card-pad empty">
      <div class="ic"><Icon name="spool" size={28} /></div>
      <h3>No filaments yet</h3>
      <p class="muted">Add a filament with its print settings, or import the profile its maker publishes.</p>
      <div class="acts"><button data-needs="control" class="btn" onclick={() => (importing = true)}>Import</button><button data-needs="control" class="btn btn-primary" onclick={() => (edit = { form: newForm(), saved: null })}>New filament</button></div>
    </div>
  {:else}
    <div class="card list">
      <div class="tools"><input class="input" type="search" placeholder="Search filaments" aria-label="Search filaments" bind:value={q} />
        <span class="muted">{shown.length} {shown.length === 1 ? 'filament' : 'filaments'}</span></div>
      <table>
        <thead><tr><th>Filament</th><th>Material</th><th class="r">Nozzle</th><th class="r">Bed</th><th class="r">Max flow</th><th>Printer screens</th><th>Desktop app</th></tr></thead>
        <tbody>
          {#each shown as f (f.id)}
            {@const s = onScreens(f, bambu, info.bambu.signed_in)}
            <tr onclick={() => open(f)}>
              <td><button class="name" onclick={(e) => { e.stopPropagation(); open(f); }}>{fullName(f.vendor, f.name)}</button>
                <span class="sub">{f.source ? `From ${f.source.name}` : 'Added by hand'}{#if Object.keys(f.printers).length}, own values on {Object.entries(f.printers).filter(([, v]) => ownCount(v)).map(([m]) => short(m)).join(', ')}{/if}</span></td>
              <td>{f.type}</td>
              <td class="r">{val(f, 'nozzle_temperature', ' °C')}</td>
              <td class="r">{val(f, 'textured_plate_temp', ' °C') || val(f, 'hot_plate_temp', ' °C')}</td>
              <td class="r">{val(f, 'filament_max_volumetric_speed', ' mm³/s')}</td>
              <td>{#if s.tone === 'off'}<span class="muted">{s.text}</span>{:else}<span class="chip {s.tone}">{s.text}</span>{/if}</td>
              <td><span class="chip ok">System filament</span></td>
            </tr>
          {:else}<tr><td colspan="7" class="muted">Nothing matches.</td></tr>{/each}
        </tbody>
      </table>
    </div>
  {/if}
{/if}

{#if importing}
  <FilamentImport {info} onclose={() => (importing = false)} onedit={(form) => { importing = false; edit = { form, saved: null }; }}
    ondone={async (n, close) => { if (close) importing = false; await load(true); if (n) say(`${n} filaments added.`); }} />
{/if}

{#if gone}
  <ModalShell title="Delete {fullName(gone.vendor, gone.name)}?" width="440px" busy={goneBusy} onclose={() => (gone = null)}>
    <p class="muted">It goes from the hub, from OpenPrintHQ for the desktop and from the Bambu profiles the hub made for it. Filaments you made yourself in Bambu Studio stay.</p>
    {#snippet footer()}<button class="btn" onclick={() => (gone = null)} disabled={goneBusy}>Cancel</button><button class="btn btn-danger" onclick={remove} disabled={goneBusy}>{goneBusy ? 'Deleting' : 'Delete'}</button>{/snippet}
  </ModalShell>
{/if}

<style>
  .list { padding: 0; overflow-x: auto; }
  .tools { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; font-size: calc(13px * var(--ophq-text-scale, 1)); }
  .tools .input { max-width: 320px; }
  table { width: 100%; border-collapse: collapse; font-size: calc(14px * var(--ophq-text-scale, 1)); }
  th { text-align: left; font: 500 12.5px var(--ah-font-sans); color: var(--ah-text-2); padding: 8px 16px; border-bottom: 1px solid var(--ah-row-line); white-space: nowrap; }
  td { padding: 10px 16px; border-bottom: 1px solid var(--ah-row-line); vertical-align: middle; }
  tbody tr { cursor: pointer; }
  tbody tr:hover { background: var(--ah-panel); }
  tbody tr:last-child td { border-bottom: 0; }
  .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .name { background: none; border: 0; padding: 0; font: 550 14px var(--ah-font-sans); color: var(--ah-text); cursor: pointer; text-align: left; }
  .sub { display: block; font-size: calc(12.5px * var(--ophq-text-scale, 1)); color: var(--ah-text-2); margin-top: 2px; }
  .note { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border-radius: var(--ah-radius-choice); font-size: calc(13.5px * var(--ophq-text-scale, 1)); border: 1px solid var(--ah-chip-warn-line); background: var(--ah-chip-warn-bg); }
  .toast { padding: 10px 14px; border-radius: var(--ah-radius-choice); font-size: calc(13.5px * var(--ophq-text-scale, 1)); border: 1px solid var(--ah-chip-ok-line); background: var(--ah-chip-ok-bg); }
  .toast.err { border-color: var(--ah-chip-bad-line); background: var(--ah-chip-bad-bg); }
  .empty { text-align: center; padding: 42px; }
  .empty p { max-width: 48ch; margin: 8px auto 0; }
  .acts { display: flex; gap: 10px; justify-content: center; margin-top: 16px; }
</style>
