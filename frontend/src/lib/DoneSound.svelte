<script>
  // Settings, Just for you: a sound in this browser when a print is done, for this person.
  import { playDone } from 'openprinthq-ui';
  import { api } from './api.js';
  import { session } from './session.svelte.js';

  let on = $derived(!!session.me?.prefs?.done_sound);
  let note = $state('');
  async function set(v) {
    on = v; note = '';
    try {
      await api.put('/api/me/prefs', { done_sound: v });
      if (session.me?.prefs) session.me.prefs.done_sound = v;
      if (v) await hear();
    } catch (e) { on = !v; note = e.message || 'Your choice was not saved.'; }
  }
  async function hear() { note = (await playDone()) ? '' : 'This browser blocks sounds on this page. Allow them in its settings for this site.'; }
</script>

<section class="ah-glass ah-card" id="done-sound">
  <div class="ah-kv"><h2 class="ah-card-title">Sound when a print is done</h2>
    <button type="button" class="btn sm" onclick={hear}>Try it</button></div>
  <label class="ah-kv" style="justify-content:flex-start;gap:10px;cursor:pointer"><input type="checkbox" style="width:auto;flex:none" checked={on} onchange={(e) => set(e.currentTarget.checked)} />
    <span>Play a sound when a print is done</span></label>
  <p class="ah-muted" style="margin-top:-6px">Just for you, on any page of the hub or the farm that is open. The printers themselves stay quiet.</p>
  {#if note}<p style="color:var(--ah-chip-bad-text)" role="alert">{note}</p>{/if}
</section>
