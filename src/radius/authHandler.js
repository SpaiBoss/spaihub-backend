import crypto from 'node:crypto';
import prisma from '../utils/prisma.js';
import {
  authorizeReauth,
  sessionTimeoutForEntitlement,
  FALLBACK_SLICE_SECONDS,
} from '../services/entitlementService.js';
import { buildAcceptAttributes, DEFAULT_INTERIM_INTERVAL } from './vendors.js';
import { allowAuthAttempt, recordAuthFailure, clearAuthFailures } from './authThrottle.js';

/**
 * Handle a decoded Access-Request. Never logs the password or shared secret.
 * PAP User-Password only (document PAP in Setup guide / Help).
 *
 * @param {{ router: object, attributes: Record<string, unknown> }} input
 * @returns {Promise<{ code: 'Access-Accept'|'Access-Reject', attributes: object, reason?: string }>}
 */
export async function handleAccessRequest({ router, attributes }) {
  const username = String(attributes['User-Name'] || '').trim();
  const password = String(attributes['User-Password'] || '');

  if (!username || !password) {
    return reject('MISSING_CREDENTIALS');
  }

  if (!allowAuthAttempt(router.id, username)) {
    return reject('RATE_LIMITED');
  }

  const now = new Date();
  const transaction = await prisma.transaction.findFirst({
    where: {
      routerId: router.id,
      hotspotUsername: username,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
    },
    include: { package: true },
    orderBy: { sessionEnd: 'desc' },
  });

  if (!transaction) {
    recordAuthFailure(router.id, username);
    return reject('NO_SESSION');
  }

  if (!safeEqualPin(password, transaction.hotspotPin)) {
    recordAuthFailure(router.id, username);
    return reject('BAD_PASSWORD');
  }

  const decision = await authorizeReauth({ routerId: router.id, username });
  if (!decision.allowed) {
    recordAuthFailure(router.id, username);
    return reject(decision.reason || 'NOT_ALLOWED');
  }

  clearAuthFailures(router.id, username);

  const sessionTimeout = decision.sessionTimeout
    || sessionTimeoutForEntitlement(decision.entitlement)
    || FALLBACK_SLICE_SECONDS;

  const caps = router.capabilities || {};
  const limits = {
    sessionTimeout,
    idleTimeout: caps.idleTimeout ? 600 : null,
    upKbps: decision.transaction?.package?.uploadSpeedMbPerSec
      ? decision.transaction.package.uploadSpeedMbPerSec * 8000
      : 0,
    downKbps: 0,
    interimInterval: caps.interimAccounting ? DEFAULT_INTERIM_INTERVAL : null,
  };

  // Platform download cap (same idea as MikroTik global env), if set.
  const downMb = Number(process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC || 0);
  if (downMb > 0) limits.downKbps = downMb * 8000;

  const vendorProfile = router.vendorProfile || 'radius-generic-basic';
  const acceptAttrs = buildAcceptAttributes(vendorProfile, limits);

  return {
    code: 'Access-Accept',
    attributes: acceptAttrs,
  };
}

function reject(reason) {
  return { code: 'Access-Reject', attributes: {}, reason };
}

function safeEqualPin(presented, stored) {
  if (presented == null || stored == null) return false;
  const a = Buffer.from(String(presented), 'utf8');
  const b = Buffer.from(String(stored), 'utf8');
  if (a.length !== b.length) {
    // Still do a compare to reduce timing signal on length-only short-circuit for tiny PINs.
    crypto.timingSafeEqual(Buffer.alloc(1), Buffer.alloc(1));
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}
