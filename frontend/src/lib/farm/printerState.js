/** How a printer of GET /api/farm reads on a label: { key, label, tone, paused, needsPlate }. */
export function printerState(p) {
  const paused = !!p.busy && /pause|attention/.test(p.state || '');
  const needsPlate = !!p.online && !p.busy && !p.ready;
  const is = (key, label, tone) => ({ key, label, tone, paused, needsPlate });
  if (p.out_of_service) return is('service', 'Out of service', 'bad');
  if (!p.online) return is('offline', 'Offline', 'neutral');
  if (p.error) return is('error', 'Error', 'bad');
  if (paused) return is('paused', 'Paused', 'warn');
  if (p.busy) return is('printing', 'Printing', 'live');
  return p.ready ? is('ready', 'Ready', 'ok') : is('clear', 'Needs the plate cleared', 'warn');
}
