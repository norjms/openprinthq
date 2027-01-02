<script>
  // How pages look for this person, in the hub and in the farm: their colors, transparency, text size and accessibility aids.
  import { ColorChoice, ACCENTS, TINTS, colorNotes } from 'openprinthq-ui';
  import Card from './Card.svelte';
  import { THEMES, REDUCE, AIDS, SCALE, look, setLook, preview } from '#lib/theme.svelte.js';
  const flip = (k) => setLook({ a11y: look.a11y.includes(k) ? look.a11y.filter((x) => x !== k) : [...look.a11y, k] });
  const notes = $derived(colorNotes(look.adjusted));
</script>

<Card id="appearance" title="Appearance" about="Just for you, on every device you sign in on, for the hub's pages and the farm's.">
  {#if Object.keys(THEMES).length > 1}
    <div class="ah-field" style="width:280px"><label for="theme">Theme</label>
      <select id="theme" class="input" value={look.theme} onchange={(e) => setLook({ theme: e.currentTarget.value })}>
        {#each Object.entries(THEMES) as [k, l]}<option value={k}>{l}</option>{/each}
      </select></div>
  {/if}
  <div class="panel" style="padding:12px 16px">
    <ColorChoice label="Accent" about="Buttons, links, progress and what is selected." presets={ACCENTS} value={look.accent} note={notes.accent}
      onpreview={(accent) => preview({ accent })} onchange={(accent) => setLook({ accent })} />
  </div>
  <div class="panel" style="padding:12px 16px">
    <ColorChoice label="Background" about="Pages take the color's tone and stay dark." presets={TINTS} value={look.tint} note={notes.tint}
      onpreview={(tint) => preview({ tint })} onchange={(tint) => setLook({ tint })} />
  </div>
  <div class="panel ah-kv" style="padding:12px 16px;flex-wrap:wrap"><div style="min-width:min(240px,100%)"><div style="font-weight:600">Reduce transparency</div><div class="ah-muted">Solid cards instead of glass. Follows your device unless set here.</div></div>
    <div class="ah-seg" role="group" aria-label="Reduce transparency">
      {#each Object.entries(REDUCE) as [k, l]}<button type="button" aria-pressed={look.reduce === k} onclick={() => setLook({ reduce: k })}>{l}</button>{/each}
    </div></div>
  <div class="panel" style="padding:12px 16px">
    <label for="text-size" style="font-weight:600">Text size, {Math.round(look.scale * 100)}%</label>
    <input id="text-size" type="range" min={SCALE[0]} max={SCALE[1]} step="0.05" value={look.scale} style="width:100%"
      oninput={(e) => preview({ scale: Number(e.currentTarget.value) })} onchange={(e) => setLook({ scale: Number(e.currentTarget.value) })} />
    <div class="ah-kv ah-muted" style="justify-content:space-between"><span>Smaller</span>{#if look.scale !== 1}<button type="button" class="btn sm" onclick={() => setLook({ scale: 1 })}>Back to 100%</button>{/if}<span>Larger</span></div>
  </div>
  <div class="panel" style="padding:12px 16px">
    <div style="font-weight:600;margin-bottom:6px">Easier to read and use</div>
    {#each Object.entries(AIDS) as [k, l] (k)}
      <label class="aid"><input type="checkbox" checked={look.a11y.includes(k)} onchange={() => flip(k)} />{l}</label>
    {/each}
  </div>
</Card>

<style>
  .aid { display: flex; align-items: center; gap: 10px; min-height: 32px; cursor: pointer; }
</style>
