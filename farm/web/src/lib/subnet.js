// OpenPrintHQ, default network for the Add a printer form.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The scan box and the IP address hint start on the network the farm's printers
// are already on. With no printers yet (a first install) they start on
// 192.168.1.0/24, the most common home and small-office LAN. When printers sit on
// more than one subnet, the first printer in the list (the order the engine
// returns and the Printers page shows) decides.

export const FIRST_INSTALL_SUBNET = '192.168.1.0/24';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function octets(ip) {
  const m = String(ip || '').trim().match(IPV4);
  if (!m) return null;
  const q = m.slice(1, 5).map(Number);
  return q.every((x) => x >= 0 && x <= 255) ? q : null;
}

// The /24 an IPv4 address sits in, or null when it isn't one (a hostname, empty).
export function subnet24(ip) {
  const q = octets(ip);
  return q ? `${q[0]}.${q[1]}.${q[2]}.0/24` : null;
}

// Accepts the engine's printer list in any of the shapes the farm already handles.
export function printerList(data) {
  return Array.isArray(data) ? data : (data?.printers || data?.items || data?.results || []);
}

// The subnet to scan by default: the first listed printer that has an IPv4
// address, else the first-install default.
export function defaultSubnet(printers) {
  for (const p of printerList(printers)) {
    const s = subnet24(p?.ip_address);
    if (s) return s;
  }
  return FIRST_INSTALL_SUBNET;
}

// An example host address on a /24, for the IP address field's hint.
export function exampleIp(cidr, host = 50) {
  const m = String(cidr || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\/\d{1,2}$/);
  const net = m ? `${m[1]}.${m[2]}.${m[3]}` : FIRST_INSTALL_SUBNET.split('.').slice(0, 3).join('.');
  return `${net}.${host}`;
}

// The subnet for one printer's own devices (its smart plug): that printer's /24,
// else the farm default.
export function printerSubnet(printers, id) {
  const list = printerList(printers);
  const p = list.find((x) => String(x?.id ?? x?.printer_id) === String(id));
  return subnet24(p?.ip_address) || defaultSubnet(list);
}

// The subnet a site connector's scan starts on: the first listed printer that is
// routed through that connector, else null (the connector's host network is used).
export function connectorSubnet(printers, routing, connectorId) {
  for (const p of printerList(printers)) {
    const pid = p?.id ?? p?.printer_id;
    if (pid == null || String(routing?.[pid] ?? '') !== String(connectorId)) continue;
    const s = subnet24(p?.ip_address);
    if (s) return s;
  }
  return null;
}
