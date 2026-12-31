// Why a background job failed, for people: what the other side said, without the program's own words around it.
const WHO = {
  openprinthq: 'The print farm', slicer: 'The slicer', spoolman: 'Spoolman', inventree: 'InvenTree', resourcespace: 'ResourceSpace', woocommerce: 'WooCommerce',
  shopify: 'Shopify', etsy: 'Etsy', authentik: 'The sign-in service', lldap: 'The list of people',
};
const plain = (s) => { try { const d = JSON.parse(s); const t = d.detail ?? d.message ?? d.error; return typeof t === 'string' ? t : s; } catch { return s; } };

/** { text, detail }: a sentence, and the rest for somebody who helps. */
export function jobReason(job) {
  const error = job.error || '';
  if (!error) return { text: job.result ? '' : job.state === 'queued' || job.state === 'running' ? 'Nothing to say yet.' : 'Nothing went wrong.', detail: job.result ? JSON.stringify(job.result, null, 2) : '' };
  const first = error.split('\n')[0].replace(/^[A-Za-z]+(Error|Exception|Failed|Timeout|Refused): /, '');
  const m = first.match(/^([a-z]+): (\d{3}|None) (.*)$/);
  const said = m ? `${WHO[m[1]] || m[1]}: ${plain(m[3]) || `answered ${m[2]}`}` : first;
  const next = job.state === 'queued' || job.state === 'running' ? ' The hub tries again by itself.' : '';
  return { text: said.replace(/[^.!?]$/, '$&.') + next, detail: error };
}
