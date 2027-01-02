<script>
  // One of a person's own colors: the presets, any other color, and back to the default. `onpreview` is called while
  // they try colors in the picker, `onchange` when they have chosen.
  import { toColor } from '../colors.js';
  let { label, about = '', presets, value = '', note = '', onpreview = () => {}, onchange = () => {} } = $props();
  const id = $props.id();
  const shown = (p) => p.value || p.shown;
  const own = $derived(!presets.some((p) => p.value === value));
</script>

<div class="cc" role="group" aria-labelledby="{id}-l">
  <div class="cc-head">
    <div><div class="cc-label" id="{id}-l">{label}</div>{#if about}<div class="ah-muted">{about}</div>{/if}</div>
    <button type="button" class="ah-btn ah-btn--ghost ah-btn--sm" disabled={!value} onclick={() => onchange('')}>Reset to default</button>
  </div>
  <div class="cc-list">
    {#each presets as p (p.name)}
      <button type="button" class="cc-one" aria-pressed={p.value === value} title={p.value ? null : 'The default'} onclick={() => onchange(p.value)}><i style:background={shown(p)}></i><span>{p.name}</span></button>
    {/each}
    <label class="cc-one" class:on={own}>
      <i class:any={!own} style:background={own ? value : null}></i><span>Your own</span>
      <input type="color" aria-label="{label}, your own color" value={value || shown(presets[0])} oninput={(e) => onpreview(toColor(e.currentTarget.value))} onchange={(e) => onchange(toColor(e.currentTarget.value))} />
    </label>
  </div>
  <div class="ah-field-help cc-note" role="status">{note}</div>
</div>

<style>
  .cc { display: flex; flex-direction: column; gap: 10px; }
  .cc-head { display: flex; align-items: center; gap: 12px; }
  .cc-head > div { flex: 1; min-width: 0; }
  .cc-label { font-weight: 600; }
  .cc-note:empty { display: none; }
  .cc-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(106px * var(--ophq-text-scale, 1)), 1fr)); gap: 8px; }
  .cc-one { position: relative; display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 6px 10px; border-radius: var(--ah-radius-btn-sm); border: 1px solid var(--ah-panel-line); background: var(--ah-field); color: var(--ah-text); font: calc(13px * var(--ophq-text-scale, 1)) var(--ah-font-sans); text-align: left; cursor: pointer; }
  .cc-one:hover { border-color: var(--ah-field-line); }
  .cc-one[aria-pressed='true'], .cc-one.on { border-color: var(--ah-accent); box-shadow: 0 0 0 1px var(--ah-accent); }
  .cc-one:focus-visible, .cc-one:focus-within:has(:focus-visible) { box-shadow: var(--ah-focus); }
  .cc-one i { width: 22px; height: 22px; flex: none; border-radius: 7px; border: 1px solid var(--ah-field-line); }
  .cc-one i.any { background: conic-gradient(red, yellow, lime, aqua, blue, magenta, red); }
  .cc-one input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
</style>
