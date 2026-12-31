<script>
  // What may move between people's computers and the desktop apps (docs/apps.md, Files): kept here, set on the desktops
  // by whoever runs them.
  import { onMount } from 'svelte';
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt } from '#lib/toast.svelte.js';
  const HELP = { both: 'Bring models in from your computer and take sliced files or exports back out.', download: 'Take files out of the desktop, but not bring any in.', upload: 'Bring files in from your computer, but not take any out.', off: 'No file panel. Files reach the desktop only from the hub: the model library and Open in OrcaSlicer.' };
  let files = $state(null);
  let hasApps = $state(false);
  let saved = $state(false);    // the desktops take a few minutes to follow
  onMount(async () => { try { hasApps = (await api.get('/api/apps/v1')).apps.length > 0; files = await api.get('/api/apps/v1/files'); } catch { files = null; } });
  async function set(v) {
    if (v === files.files) return;
    files = await attempt(() => api.put('/api/apps/v1/files', { files: v }), 'Saved. It takes a few minutes to reach the desktops');
    saved = true;
  }
</script>

{#if files && (hasApps || files.files)}
  <Card id="desktop-files" title="Files in the desktop apps" about="Everyone's. Whether people can move files between their own computer and OrcaSlicer and the other desktop apps, through the desktop's file panel or by dropping a file onto it. Uploads land in the desktop's Files folder, where File, Open finds them.">
    <div style="display:grid;gap:10px" role="radiogroup" aria-label="Files in the desktop apps">
      {#each files.choices as c (c.id)}
        <label class="panel ah-kv" style="padding:12px 16px;cursor:pointer">
          <div><div style="font-weight:600">{c.label}{#if c.id === 'both'} <span class="ah-muted" style="font-weight:400">(recommended)</span>{/if}</div><div class="ah-muted">{HELP[c.id]}</div></div>
          <input type="radio" name="desktop-files" value={c.id} checked={files.files === c.id} disabled={!files.can_change} onchange={() => set(c.id)} />
        </label>
      {/each}
    </div>
    {#if saved}<p class="panel" role="status" data-testid="desktop-files-applying" style="padding:10px 16px">Saved. It takes a few minutes to reach the desktops. The shared desktops restart to pick it up, so anyone working in one should save their work, then reload the desktop's page once it is back.</p>{/if}
    {#if !files.files}<p class="ah-muted">Not chosen yet: the desktops keep what they were started with.</p>{/if}
    <p class="ah-muted">A change takes a few minutes to apply. The OpenPrintHQ installer checks for it every minute, then restarts the shared desktops with it, which takes a minute or two more; anyone working in one should save first. Each person's own desktop takes it the next time it starts. Running the desktops yourself, set {#if files.env}<code>SELKIES_FILE_TRANSFERS={files.env.SELKIES_FILE_TRANSFERS || '""'}</code> and <code>SELKIES_UI_SIDEBAR_SHOW_FILES={files.env.SELKIES_UI_SIDEBAR_SHOW_FILES}</code>{:else}<code>SELKIES_FILE_TRANSFERS</code> and <code>SELKIES_UI_SIDEBAR_SHOW_FILES</code>{/if} on them.</p>
  </Card>
{/if}
