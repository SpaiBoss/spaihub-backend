import prisma from '../utils/prisma.js';
import { DATA_CAP } from '../adapters/capabilities.js';
import { sumUsageForTransaction, estimateOvershoot } from './usageLedger.js';

/** Default interim window for accounting-fallback (seconds). Short so overshoot stays small. */
export const FALLBACK_SLICE_SECONDS = 5 * 60;

/**
 * Enforcement mode for a node given its sellable dataCap.
 * MikroTik / router-enforced → ROUTER. Accounting fallback → ACCOUNTING_FALLBACK. Else NONE.
 */
export function enforcementModeForCapabilities(capabilities) {
  const dataCap = capabilities?.dataCap;
  if (dataCap === DATA_CAP.ROUTER) return 'ROUTER';
  if (dataCap === DATA_CAP.ACCOUNTING_FALLBACK) return 'ACCOUNTING_FALLBACK';
  return 'NONE';
}

/**
 * Live entitlement for a paid transaction: remaining time and bytes, and whether re-auth is allowed.
 *
 * @param {object} transaction SUCCESS row with package relation or package fields
 * @param {{ capabilities?: object }} [router]
 */
export async function getEntitlement(transaction, router = {}) {
  const now = new Date();
  const sessionEnd = transaction.sessionEnd ? new Date(transaction.sessionEnd) : null;
  const timeExpired = sessionEnd ? sessionEnd.getTime() <= now.getTime() : false;
  const remainingSeconds = sessionEnd
    ? Math.max(0, Math.floor((sessionEnd.getTime() - now.getTime()) / 1000))
    : 0;

  const pkg = transaction.package || transaction;
  const allowanceMb = pkg.dataCapMb ?? null;
  const allowanceBytes = allowanceMb != null && allowanceMb > 0 ? BigInt(allowanceMb) * 1024n * 1024n : null;

  const usage = transaction.id
    ? await sumUsageForTransaction(transaction.id)
    : { totalOctets: 0n, inputOctets: 0n, outputOctets: 0n, sessionSeconds: 0, events: 0 };

  const remainingBytes =
    allowanceBytes == null ? null : allowanceBytes > usage.totalOctets ? allowanceBytes - usage.totalOctets : 0n;

  const dataExhausted = remainingBytes != null && remainingBytes <= 0n;
  const overshootBytes = estimateOvershoot(usage.totalOctets, allowanceBytes);
  const mode = enforcementModeForCapabilities(router.capabilities || transaction.capabilities);

  const allowed = transaction.status === 'SUCCESS' && !timeExpired && !dataExhausted;

  return {
    allowed,
    reason: !allowed
      ? timeExpired
        ? 'TIME_EXPIRED'
        : dataExhausted
          ? 'DATA_EXHAUSTED'
          : 'NOT_ACTIVE'
      : null,
    remainingSeconds,
    remainingBytes,
    allowanceBytes,
    usedBytes: usage.totalOctets,
    overshootBytes,
    enforcementMode: transaction.enforcementMode || mode,
    approximate: mode === 'ACCOUNTING_FALLBACK' || (router.capabilities?.dataCap === DATA_CAP.ACCOUNTING_FALLBACK),
  };
}

/**
 * Session-Timeout (seconds) to put on the next auth reply.
 * ROUTER / NONE: full remaining time.
 * ACCOUNTING_FALLBACK: min(remaining, FALLBACK_SLICE_SECONDS) so SpaiHub re-checks often.
 */
export function sessionTimeoutForEntitlement(entitlement) {
  if (!entitlement.allowed) return 0;
  const remaining = entitlement.remainingSeconds || 0;
  if (entitlement.enforcementMode === 'ACCOUNTING_FALLBACK') {
    return Math.min(remaining, FALLBACK_SLICE_SECONDS);
  }
  return remaining;
}

/**
 * Decide whether a username may re-authenticate on a node. Used by RADIUS / FAS paths.
 */
export async function authorizeReauth({ routerId, username }) {
  const now = new Date();
  const transaction = await prisma.transaction.findFirst({
    where: {
      routerId,
      hotspotUsername: username,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
    },
    include: { package: true },
    orderBy: { sessionEnd: 'desc' },
  });

  if (!transaction) {
    return { allowed: false, reason: 'NO_SESSION', entitlement: null, transaction: null };
  }

  const router = await prisma.router.findUnique({
    where: { id: routerId },
    select: { id: true, capabilities: true, adapterType: true },
  });

  const entitlement = await getEntitlement(transaction, router || {});
  return {
    allowed: entitlement.allowed,
    reason: entitlement.reason,
    entitlement,
    transaction,
    sessionTimeout: sessionTimeoutForEntitlement(entitlement),
  };
}

/**
 * After ingesting usage, end sessions that are over their allowance under accounting-fallback.
 * Returns the number of sessions ended.
 */
export async function enforceExhaustedSessions(routerId) {
  const now = new Date();
  const sessions = await prisma.transaction.findMany({
    where: {
      routerId,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
      enforcementMode: 'ACCOUNTING_FALLBACK',
    },
    include: { package: true },
  });

  const { endHotspotSession } = await import('./sessionLifecycle.js');
  let ended = 0;
  for (const session of sessions) {
    const entitlement = await getEntitlement(session, {});
    if (entitlement.reason === 'DATA_EXHAUSTED') {
      await endHotspotSession(session);
      ended += 1;
    }
  }
  return ended;
}
