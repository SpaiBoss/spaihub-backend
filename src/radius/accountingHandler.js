import { ingestUsageEvent } from '../services/usageLedger.js';
import { enforceExhaustedSessions } from '../services/entitlementService.js';
import prisma from '../utils/prisma.js';

const STATUS = Object.freeze({
  1: 'start',
  2: 'stop',
  3: 'interim',
  Start: 'start',
  Stop: 'stop',
  'Interim-Update': 'interim',
});

/**
 * Ingest a RADIUS Accounting-Request. Idempotent on eventId.
 *
 * @param {{ router: object, attributes: Record<string, unknown> }} input
 * @returns {Promise<{ code: 'Accounting-Response', inserted: boolean, ended: number }>}
 */
export async function handleAccountingRequest({ router, attributes }) {
  const username = String(attributes['User-Name'] || '').trim();
  const statusRaw = attributes['Acct-Status-Type'];
  const kind = STATUS[statusRaw] || STATUS[String(statusRaw)] || 'interim';
  const acctSessionId = String(
    attributes['Acct-Session-Id'] || attributes['Acct-Unique-Session-Id'] || ''
  ).trim();
  const sessionSeconds = Number(attributes['Acct-Session-Time'] || 0) || 0;
  const inputOctets = Number(attributes['Acct-Input-Octets'] || 0) || 0;
  const outputOctets = Number(attributes['Acct-Output-Octets'] || 0) || 0;

  // Stable idempotency key: NAS + session + status + reported session time (interim ticks change).
  const eventId = [
    router.id,
    acctSessionId || username || 'unknown',
    kind,
    sessionSeconds,
    inputOctets,
    outputOctets,
  ].join(':');

  let sessionId = null;
  let activeTx = null;
  if (username) {
    const now = new Date();
    activeTx = await prisma.transaction.findFirst({
      where: {
        routerId: router.id,
        hotspotUsername: username,
        status: 'SUCCESS',
        OR: [{ sessionEnd: { gt: now } }, { sessionEnd: { gte: new Date(now.getTime() - 24 * 3600 * 1000) } }],
      },
      orderBy: { sessionEnd: 'desc' },
      select: { id: true, subscriberMac: true, routerSessionId: true },
    });
    sessionId = activeTx?.id ?? null;

    if (activeTx && acctSessionId && (kind === 'start' || kind === 'interim')) {
      const data = { routerSessionId: acctSessionId };
      const csid = attributes['Calling-Station-Id'];
      if (csid && !activeTx.subscriberMac) {
        data.subscriberMac = normalizeMacFromRadius(csid);
      }
      await prisma.transaction.update({
        where: { id: activeTx.id },
        data,
      });
    }
  }

  const result = await ingestUsageEvent(router, {
    eventId,
    username: username || 'unknown',
    kind,
    inputOctets,
    outputOctets,
    sessionSeconds,
    sessionId,
    recordedAt: new Date(),
  });

  const ended = kind === 'interim' || kind === 'stop'
    ? await enforceExhaustedSessions(router.id)
    : 0;

  return {
    code: 'Accounting-Response',
    inserted: result === 'inserted',
    duplicate: result === 'duplicate',
    ended,
  };
}

function normalizeMacFromRadius(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const hex = raw.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (hex.length !== 12) return raw;
  return hex.match(/.{2}/g).join(':');
}
