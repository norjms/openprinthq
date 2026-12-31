<script>
  // Which alerts go to the phone app and to the installation's other channels, and the quiet hours.
  import Card from './Card.svelte';
  import { api } from '#lib/api.js';
  import { attempt, toast } from '#lib/toast.svelte.js';
  import { can } from '#lib/session.svelte.js';
  import { kept, putRules } from './store.svelte.js';
  const st = $derived(kept.rules);
  // The phone app is the normal way to get alerts; the others show once they are set up.
  const WAYS = { push: 'Phone app', email: 'Email', ntfy: 'ntfy', telegram: 'Telegram', slack: 'Slack' };
  const others = $derived((st?.channels || []).filter((c) => c !== 'push' && st.channels_configured.includes(c)));
  const missing = $derived((st?.channels || []).filter((c) => c !== 'push' && c !== 'email' && !st.channels_configured.includes(c)));
  const shown = $derived(['push', ...others]);
  function flip(ev, ch) {
    const cur = st.alert_rules.events[ev] || [];
    const next = cur.includes(ch) ? cur.filter((c) => c !== ch) : [...cur, ch];
    putRules({ alert_rules: { events: { ...st.alert_rules.events, [ev]: next } } });
  }
  async function test() {
    const r = await attempt(() => api.post('/api/farm/alerts/test'));
    toast(r.message, r.ok ? 'ok' : 'bad', 8000);
  }
</script>

{#snippet side()}
  {#if can('connections')}<a class="btn sm" href="/connections">{others.length ? 'Other ways' : 'Add another way'}</a>{/if}
  {#if can('farm_control') && others.length}<button class="btn sm" onclick={test}>Send a test</button>{/if}
{/snippet}

{#if st}
  <Card id="alert-ways" title="Which alerts go where" {side} data-testid="alert-ways">
    <p class="ah-muted" style="margin-top:-6px">For everyone. Alerts come to the phone app.
      {#if others.length}This installation also sends them in other ways.{/if}
      {#if missing.length}Can be added under Connections: {missing.map((c) => WAYS[c]).join(', ')}.{/if}
      What reaches you is your own choice, on <a href="/alerts">Alerts</a>.</p>
    <div class="scroll-x">
      <table class="grid">
        <thead>
          {#if others.length}<tr><th></th><th></th><th class="text-center" colspan={others.length}>Other ways</th></tr>{/if}
          <tr><th>Alert</th>{#each shown as ch (ch)}<th class="text-center">{WAYS[ch] || ch}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each Object.entries(st.alert_events) as [ev, label] (ev)}
            <tr>
              <td>{label}{#if st.urgent_events.includes(ev)}{' '}<span class="chip bad">urgent</span>{/if}</td>
              {#each shown as ch (ch)}
                <td class="text-center"><input type="checkbox" checked={(st.alert_rules.events[ev] || []).includes(ch)}
                  aria-label="{label}: {WAYS[ch] || ch}" onchange={() => flip(ev, ch)} /></td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="flex flex-wrap items-end gap-3">
      <div class="ah-field"><label for="quiet-from">Quiet hours from</label><input id="quiet-from" class="input" type="time" value={st.alert_rules.quiet_start} onchange={(e) => putRules({ alert_rules: { quiet_start: e.currentTarget.value } })} /></div>
      <div class="ah-field"><label for="quiet-to">to</label><input id="quiet-to" class="input" type="time" value={st.alert_rules.quiet_end} onchange={(e) => putRules({ alert_rules: { quiet_end: e.currentTarget.value } })} /></div>
      <div class="ah-field"><label for="quiet-mode">During quiet hours, send</label>
        <select id="quiet-mode" class="input" style="width:auto" value={st.alert_rules.quiet_mode} onchange={(e) => putRules({ alert_rules: { quiet_mode: e.currentTarget.value } })}>
          <option value="urgent">only urgent alerts</option><option value="none">nothing</option><option value="off">everything (no quiet hours)</option>
        </select></div>
      <span class="ah-muted" style="padding-bottom:10px">Time zone: {(st.alert_rules.timezone || '').replaceAll('_', ' ')}. <a href="/settings?tab=installation#time-zone">Change</a></span>
    </div>
    {#if others.length}<p class="ah-muted">ntfy and Telegram get the camera's photo with a finished or failed print. Slack and email get a link.</p>{/if}
  </Card>
{/if}
