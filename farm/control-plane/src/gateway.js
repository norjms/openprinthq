// The gateway secret: what tells a request that came through the reverse proxy, with the identity it vouches for, from
// one that reached the control-plane some other way.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Closed when it is not set: without OPHQ_GATEWAY_SECRET nobody's X-authentik-* headers are believed, so a deployment
// that lost the setting signs people out instead of letting anyone say who they are.
import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = process.env.OPHQ_GATEWAY_SECRET || '';

export const gatewayConfigured = (secret = SECRET) => !!secret;

function same(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Whether a request carries the gateway's secret, in its header. Nothing else counts, an address least of all. */
export function fromGateway(req, secret = SECRET) {
  return !!secret && same(req.headers['x-ophq-gateway'], secret);
}

/** An identity header the gateway vouches for, or null. */
export function vouched(req, name, secret = SECRET) {
  return (fromGateway(req, secret) && req.headers[name]) || null;
}

// A printer behind a connector has its camera's frames relayed by the control-plane, and the engine fetches them from an
// address it keeps with the printer: it cannot send a header with it. That address carries a pass made for that one
// printer's frames, which opens nothing else and does not give the gateway secret away to a log or a backup.
export function framePass(userId, printerId, secret = SECRET) {
  return secret ? createHmac('sha256', secret).update(`camera-frame|${Number(userId)}|${Number(printerId)}`).digest('base64url') : '';
}

export function framePassFits(req, userId, printerId, secret = SECRET) {
  return !!secret && (fromGateway(req, secret) || same(req.query?.pass, framePass(userId, printerId, secret)));
}
