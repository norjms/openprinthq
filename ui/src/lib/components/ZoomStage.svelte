<script>
  import { FIT, zoomAt, panBy } from '../zoom.js';
  /** A picture or video to look at closely: the wheel, two fingers or the buttons zoom, a drag moves it, and a
   *  double-click is the page's to use (leaving full screen).
   *  @type {{ label?: string, ondblclick?: (e: MouseEvent) => void, children?: import('svelte').Snippet }} */
  let { label = 'Picture', ondblclick, children } = $props();
  let view = $state({ ...FIT });
  let box = $state(null);
  let dragging = $state(false);
  const fingers = new Map();
  let spread = 0;

  const size = () => box.getBoundingClientRect();
  function by(factor) { const r = size(); view = zoomAt(view, r.width, r.height, r.width / 2, r.height / 2, view.scale * factor); }
  function fit() { view = { ...FIT }; }

  function wheel(e) {
    e.preventDefault();
    const r = size();
    view = zoomAt(view, r.width, r.height, e.clientX - r.left, e.clientY - r.top, view.scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.002)));
  }
  const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  function down(e) {
    if (e.button || e.target.closest('button')) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) spread = gap();
  }
  function move(e) {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const r = size();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()], now = gap();
      if (spread) view = zoomAt(view, r.width, r.height, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, view.scale * (now / spread));
      spread = now;
    } else if (fingers.size === 1 && view.scale > 1) {
      dragging = true;
      view = panBy(view, r.width, r.height, e.clientX - was.x, e.clientY - was.y);
    }
  }
  function up(e) { fingers.delete(e.pointerId); spread = 0; if (!fingers.size) dragging = false; }
  function key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
    if (e.key === '+' || e.key === '=') by(1.5);
    else if (e.key === '-') by(1 / 1.5);
    else if (e.key === '0') fit();
  }
  // The wheel must not scroll the page, which only a listener that is not passive can stop.
  $effect(() => { const el = box; el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel); });
</script>

<svelte:window onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="stage" class:zoomed={view.scale > 1} class:dragging role="group" aria-label={label} bind:this={box} onpointerdown={down}
     ondblclick={(e) => { if (!e.target.closest('button')) ondblclick?.(e); }}>
  <div class="inner" data-testid="zoomed" style="transform:translate({view.x}px,{view.y}px) scale({view.scale})">{@render children?.()}</div>
  <div class="zoom" role="group" aria-label="Zoom">
    <button type="button" onclick={() => by(1 / 1.5)} disabled={view.scale <= 1} aria-label="Zoom out">−</button>
    <button type="button" class="now" onclick={fit} disabled={view.scale <= 1} aria-label="Show the whole picture">{Math.round(view.scale * 100)}%</button>
    <button type="button" onclick={() => by(1.5)} disabled={view.scale >= 8} aria-label="Zoom in">+</button>
  </div>
</div>

<style>
  .stage { position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; }
  .stage.zoomed { cursor: grab; }
  .stage.dragging { cursor: grabbing; }
  .inner { width: 100%; height: 100%; transform-origin: 0 0; display: flex; align-items: center; justify-content: center; }
  .inner :global(img), .inner :global(video) { -webkit-user-drag: none; pointer-events: none; }
  .zoom { position: absolute; right: 14px; bottom: 14px; z-index: 2; display: flex; gap: 2px; padding: 3px; border-radius: 999px;
          background: rgb(from var(--ah-field) r g b / 0.74); border: 1px solid var(--ah-field-line); }
  .zoom button { min-width: 36px; height: 36px; border: 0; border-radius: 999px; background: transparent; color: var(--ah-text); font: inherit; font-size: calc(18px * var(--ophq-text-scale, 1)); cursor: pointer; }
  .zoom .now { min-width: 58px; font-size: calc(13px * var(--ophq-text-scale, 1)); font-weight: 600; font-variant-numeric: tabular-nums; }
  .zoom button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); }
  .zoom button:disabled { opacity: 0.5; cursor: default; }
</style>
