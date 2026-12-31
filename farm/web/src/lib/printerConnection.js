// How the farm reaches a printer, as its Settings window edits it: name, address, port, access code or key, model.
// SPDX-License-Identifier: AGPL-3.0-or-later

const kindOf = (p) => String(p?.connection_type || 'bambu').toLowerCase();

/** Which of the fields a kind of printer has, and what its secret is called. */
export function connectionFields(printer) {
  const kind = kindOf(printer);
  const secret = {
    bambu: { key: 'access_code', label: 'Access code' },
    prusalink: { key: 'moonraker_api_key', label: 'PrusaLink password' },
    duet: { key: 'moonraker_api_key', label: 'Password' },
    klipper: { key: 'moonraker_api_key', label: 'API key' },
    octoprint: { key: 'moonraker_api_key', label: 'API key' }
  }[kind] || null;
  return { kind, port: kind !== 'bambu' && kind !== 'obico', secret };
}

/** The form as it opens. The secret is never shown: an empty box keeps the saved one. */
export function connectionForm(printer) {
  return {
    name: printer?.name || '', ip_address: printer?.ip_address || '', model: printer?.model || '',
    port: printer?.moonraker_port ?? '', secret: ''
  };
}

/** Only what somebody changed, as the engine takes it; null when nothing was. */
export function connectionChanges(printer, form) {
  const was = connectionForm(printer), f = connectionFields(printer), out = {};
  const text = (v) => String(v ?? '').trim();
  for (const k of ['name', 'ip_address', 'model']) if (text(form[k]) !== text(was[k])) out[k] = text(form[k]) || null;
  if (f.port && text(form.port) !== text(was.port) && Number(form.port) > 0) out.moonraker_port = Number(form.port);
  if (f.secret && text(form.secret)) out[f.secret.key] = text(form.secret);
  return Object.keys(out).length ? out : null;
}

/** What is wrong with the form, in words; '' when it can be saved. */
export function connectionProblem(printer, form) {
  if (!String(form.name || '').trim()) return 'The printer needs a name.';
  if (!String(form.ip_address || '').trim()) return 'The printer needs an address.';
  const port = String(form.port ?? '').trim();
  if (connectionFields(printer).port && port && !(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) < 65536)) return 'The port is a number from 1 to 65535.';
  return '';
}

/** Whether the farm has to reach the printer in another way than before, so that it is worth trying first. */
export const reachesAnew = (changes) => !!changes && ['ip_address', 'moonraker_port', 'moonraker_api_key', 'access_code'].some((k) => k in changes);
