<script>
  // What people write down about files: a note, a link, tags and the folder. For several files at once only the tags and
  // the folder, and only what was filled in changes.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  import { onMount } from 'svelte';
  import { api } from '#lib/api.js';
  import ModalShell from '#lib/components/ModalShell.svelte';
  import TagField from '#lib/components/TagField.svelte';

  /** files: rows of fileTable.js. ondone(text) after a save. */
  let { files, folders = [], tags = [], onclose = () => {}, ondone = () => {} } = $props();
  // svelte-ignore state_referenced_locally
  const one = files.length === 1 ? files[0] : null, KEEP = 'keep', NEW = 'new';
  let f = $state({ note: '', link: one?.link || '', tags: one ? one.tags.map((t) => t.name) : [], folder: one ? String(one.folder ?? 0) : KEEP, name: '' });
  let was = '', field = $state(null), ready = $state(!one), busy = $state(false), err = $state('');
  onMount(async () => {
    if (!one) return;
    try { if (one.notes) f.note = was = (await api.libraryFile(one.id)).notes || ''; ready = true; }
    catch { err = 'The note could not be read. Close this and try again.'; }
  });

  async function save() {
    busy = true; err = '';
    const ids = files.map((x) => x.id);
    try {
      field?.finish();
      if (one) {
        const c = {};
        if (f.note.trim() !== was) c.notes = f.note.trim();
        if (f.link.trim() !== one.link) c.external_url = f.link.trim();
        if (Object.keys(c).length) await api.fileUpdate(one.id, c);
      }
      const old = one ? one.tags.map((t) => t.name) : [];
      if (f.tags.length !== old.length || f.tags.some((t) => !old.includes(t))) {
        const known = new Map(tags.map((t) => [t.name.toLowerCase(), t.id])), tagIds = [];
        for (const n of f.tags) tagIds.push(known.get(n.toLowerCase()) ?? (await api.fileTagCreate(n)).id);
        await api.fileTagAssign(ids, tagIds, one ? 'replace' : 'add');
      }
      if (f.folder === NEW && f.name.trim()) await api.filesMove(ids, (await api.folderCreate(f.name.trim())).id);
      else if (f.folder !== KEEP && f.folder !== NEW && (!one || Number(f.folder) !== (one.folder ?? 0))) await api.filesMove(ids, Number(f.folder) || null);
      ondone(one ? 'Saved.' : `${files.length} files changed.`);
    } catch (e) {
      err = /must start with http/.test(e.message) ? 'A link starts with https://.' : e.message || 'It could not be saved. Try again.';
    } finally { busy = false; }
  }
</script>

<ModalShell title={one ? 'Notes and tags' : `${files.length} files`} subtitle={one?.name || 'Tags are added to the ones each file has.'} width="520px" {busy} {onclose}>
  {#if one}
    <div class="field"><label for="fd-note">Note</label><textarea id="fd-note" rows="4" bind:value={f.note} disabled={!ready} placeholder="What to know when printing it"></textarea></div>
    <div class="field"><label for="fd-link">Link</label><input id="fd-link" type="url" bind:value={f.link} placeholder="https://" /></div>
  {/if}
  <TagField bind:this={field} bind:names={f.tags} all={tags} id="fd-tags" label={one ? 'Tags' : 'Add these tags'} />
  <div class="field"><label for="fd-folder">Folder</label>
    <select id="fd-folder" bind:value={f.folder}>
      {#if !one}<option value={KEEP}>Leave them where they are</option>{/if}
      <option value="0">No folder</option>
      {#each folders as d (d.id)}<option value={String(d.id)} disabled={d.readonly}>{d.path}</option>{/each}
      <option value={NEW}>New folder</option>
    </select>
  </div>
  {#if f.folder === NEW}<div class="field"><label for="fd-new">Name of the new folder</label><input id="fd-new" bind:value={f.name} maxlength="255" /></div>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#snippet footer()}<button class="btn btn-ghost" onclick={onclose} disabled={busy}>Cancel</button><button class="btn btn-primary" onclick={save} disabled={busy || !ready || (f.folder === NEW && !f.name.trim())}>{busy ? 'Saving' : 'Save'}</button>{/snippet}
</ModalShell>

<style>.err { color: var(--ophq-danger); font-size: 0.9rem; } textarea { width: 100%; resize: vertical; }</style>
