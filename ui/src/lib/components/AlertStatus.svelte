<script>
  // An alert's status label. Press it for what the alert is about and the steps that fix or close it (alertMenu.js).
  // ask(method, path, body) asks the hub; perms are the person's permissions; onchange runs after a step.
  import StatusMenu from './StatusMenu.svelte';
  import { alertMenu } from '../alertMenu.js';
  /** @type {{ a: any, ask: (method: string, path: string, body?: any) => Promise<any>, perms?: string[], onchange?: () => any }} */
  let { a, ask, perms = [], onchange = () => {} } = $props();
  const WORDS = { open: ['Open', 'warn'], fixed: ['Fixed', 'ok'], dismissed: ['Dismissed', 'neutral'], resolved: ['Cleared up', 'ok'] };
  const open = $derived(a.state === 'open');
  const words = $derived(open && a.urgent ? ['Urgent', 'bad'] : WORDS[a.state] || [a.state, 'neutral']);
  const step = async (fn) => { const r = await fn(); await onchange(); return r; };
  async function load() {
    const full = await ask('GET', `/api/alerts/${a.id}`), name = encodeURIComponent(full.context?.printer || '');
    const fixed = (how) => ask('POST', `/api/alerts/${a.id}/fixed`, { how });
    return alertMenu(full, { control: perms.includes('farm_control'), close: perms.some((p) => p !== 'view') }, {
      clearPlate: (check) => step(async () => {
        if (check) { const r = await ask('POST', `/api/plate-checks/${check.id}/pass`, { set_ready: true }); if (r?.ready_error) throw new Error(r.ready_error); }
        else await ask('POST', `/api/farm/printers/${name}/command`, { command: 'set_ready', args: null, confirm: false });
        await fixed(check ? 'plate check passed' : 'set ready');
      }),
      way: (id) => step(() => ask('POST', `/api/alerts/${a.id}/do/${id}`, { values: {} })),
      dismiss: () => step(() => ask('POST', `/api/alerts/${a.id}/dismiss`))
    });
  }
</script>

<StatusMenu label={words[0]} tone={words[1]} name={a.title} load={open ? load : null} href={open ? `/alerts/${a.id}` : ''} hrefLabel="Open the alert" />
