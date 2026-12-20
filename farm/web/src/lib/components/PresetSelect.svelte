<script>
  import Icon from '$lib/components/AppIcon.svelte';
  // OpenPrintHQ Farm, the searchable dropdown the farm's long lists use.
  // SPDX-License-Identifier: AGPL-3.0-or-later
  // Native <select> is unusable for long lists (OrcaSlicer's filament list alone is ~1000 entries), so this is a
  // type-to-filter dropdown. Its list is solid (.ophq-popover in app.css), never glass, so the fields behind it
  // never show through. Options: { value, label, sub?, swatch?, group?, disabled? }. Options whose label contains
  // `priority` are floated to the top. Arrow keys move, Enter picks, Escape closes.
  let {
    options = [],
    value = $bindable(),
    placeholder = 'Search',
    priority = '',
    id = undefined,
    disabled = false,
    searchable = true,
    onchange = undefined
  } = $props();

  let open = $state(false);
  let filter = $state('');
  let active = $state(0);
  let wrap;
  let listEl = $state(null);
  const listId = `ps-${Math.random().toString(36).slice(2, 9)}`;

  const selected = $derived(options.find((o) => o.value === value) || null);

  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    let list = q
      ? options.filter((o) => (o.label + ' ' + (o.sub || '')).toLowerCase().includes(q))
      : options.slice();
    const p = (priority || '').trim().toLowerCase();
    if (p) {
      list = list.slice().sort((a, b) => {
        const am = a.label.toLowerCase().includes(p) ? 0 : 1;
        const bm = b.label.toLowerCase().includes(p) ? 0 : 1;
        return am - bm;
      });
    }
    return list.slice(0, 200); // cap render for perf; filter to narrow further
  });

  function pick(o) {
    if (!o || o.disabled) return;
    value = o.value; open = false; filter = '';
    onchange?.(o.value);
  }
  function openMenu() {
    if (disabled) return;
    open = true; filter = '';
    const at = shown.findIndex((o) => o.value === value);
    active = at >= 0 ? at : 0;
    queueMicrotask(scrollActive);
  }
  function scrollActive() {
    listEl?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function onKey(e) {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { openMenu(); return; }
      const n = shown.length;
      if (!n) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      queueMicrotask(scrollActive);
    } else if (e.key === 'Enter') {
      if (open) { e.preventDefault(); pick(shown[active]); }
    } else if (e.key === 'Escape') {
      // Escape closes the open list only: the dialog the list sits in must not close with it.
      if (open) { e.preventDefault(); e.stopPropagation(); open = false; filter = ''; }
    } else if (e.key === 'Tab') {
      open = false; filter = '';
    }
  }
  function onWindowPointer(e) {
    if (wrap && !wrap.contains(e.target) && !listEl?.contains(e.target)) { open = false; filter = ''; }
  }

  // The list is moved to <body> and placed against the viewport, so a dialog's scrolling body (or any other
  // clipping box) never cuts it off. It opens upward when there is more room above than below.
  let menuStyle = $state('');
  function place() {
    if (!wrap || !open) return;
    const r = wrap.getBoundingClientRect();
    const vh = window.innerHeight;
    const gap = 4, edge = 8, want = 280;
    const below = vh - r.bottom - gap - edge;
    const above = r.top - gap - edge;
    const up = below < Math.min(want, 180) && above > below;
    const h = Math.max(96, Math.min(want, up ? above : below));
    menuStyle = `left:${r.left}px;width:${r.width}px;max-height:${h}px;` +
      (up ? `bottom:${vh - r.top + gap}px;` : `top:${r.bottom + gap}px;`);
  }
  function portal(node) {
    document.body.appendChild(node);
    place();
    return { destroy() { node.remove(); } };
  }
</script>

<!-- Capture phase: a dialog that stops clicks from bubbling (so they don't close it) would otherwise keep
     this list open when someone clicks elsewhere in the dialog, and the list would cover the next field. -->
<svelte:window onpointerdowncapture={onWindowPointer} onscrollcapture={place} onresize={place} />

<div class="ps" class:dis={disabled} bind:this={wrap}>
  {#if selected?.swatch && !open}<span class="sw lead" style="background:{selected.swatch}" aria-hidden="true"></span>{/if}
  <input
    {id}
    class="input"
    class:has-sw={selected?.swatch && !open}
    type="text"
    role="combobox"
    aria-expanded={open}
    aria-controls={listId}
    aria-autocomplete="list"
    autocomplete="off"
    readonly={!searchable}
    {disabled}
    placeholder={placeholder}
    value={open ? filter : (selected?.label ?? '')}
    onfocus={openMenu}
    onclick={() => { if (!open) openMenu(); }}
    onkeydown={onKey}
    oninput={(e) => { open = true; filter = e.target.value; active = 0; }}
  />
  <span class="caret" aria-hidden="true"><Icon name="down" size={14} /></span>
  {#if open}
    <div class="menu ophq-popover" role="listbox" id={listId} bind:this={listEl} use:portal style={menuStyle}>
      {#if shown.length === 0}
        <div class="none">No matches</div>
      {:else}
        {#each shown as o, i (o.value)}
          {#if o.group && (i === 0 || shown[i - 1].group !== o.group)}
            <div class="grp">{o.group}</div>
          {/if}
          <button
            type="button"
            class="opt"
            role="option"
            data-i={i}
            aria-selected={o.value === value}
            class:sel={o.value === value}
            class:act={i === active}
            disabled={o.disabled}
            onmouseenter={() => (active = i)}
            onmousedown={(e) => { e.preventDefault(); pick(o); }}
          >
            {#if o.swatch}<span class="sw" style="background:{o.swatch}" aria-hidden="true"></span>{/if}
            <span class="txt"><span class="lbl">{o.label}</span>{#if o.sub}<span class="sub">{o.sub}</span>{/if}</span>
          </button>
        {/each}
        {#if !filter && options.length > shown.length}
          <div class="more">Type to search all {options.length}</div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .ps { position: relative; }
  .ps .input { padding-right: 2rem; cursor: text; text-overflow: ellipsis; }
  .ps .input[readonly] { cursor: pointer; }
  .ps .input.has-sw { padding-left: 2.1rem; }
  .ps.dis { opacity: 0.6; }
  .caret { position: absolute; right: 0.7rem; top: 50%; transform: translateY(-50%); color: var(--ophq-muted); font-size: 0.7rem; pointer-events: none; }
  .sw { display: inline-block; width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.35); flex: 0 0 auto; }
  .sw.lead { position: absolute; left: 0.75rem; top: 50%; transform: translateY(-50%); pointer-events: none; }
  .menu {
    position: fixed; z-index: 1000;
    max-height: 280px; overflow-y: auto; box-sizing: border-box;
    border-radius: var(--radius-sm); padding: 0.3rem;
  }
  .opt {
    display: flex; align-items: center; gap: 0.55rem; width: 100%; text-align: left; background: transparent; border: 0;
    color: var(--ophq-text); padding: 0.45rem 0.6rem; border-radius: 6px;
    font-size: 0.9rem; cursor: pointer; font-family: var(--font-ui);
  }
  .opt:disabled { color: var(--ophq-muted); cursor: not-allowed; }
  .opt.act { background: var(--ophq-surface-3); }
  .opt.sel { color: var(--ophq-primary-2); background: var(--ophq-primary-dim); }
  .txt { display: flex; flex-direction: column; min-width: 0; }
  .lbl { overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 0.76rem; color: var(--ophq-muted); }
  .grp { padding: 0.45rem 0.6rem 0.2rem; font-size: 0.72rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ophq-muted); }
  .none, .more { padding: 0.5rem 0.6rem; color: var(--ophq-muted); font-size: 0.83rem; }
</style>
