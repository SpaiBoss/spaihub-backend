import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';
import { normalizeMac } from '../utils/deviceId.js';
import { normalizeCameroonMobileLocal } from '../utils/phone.js';
import { resolvePackageAccessLimits, normalizeMaxSharedDevices } from '../utils/packageAccess.js';
import { validateAccessPolicy } from './accessPolicy.js';
import * as routerAccess from './routerAccess.js';

export const GUEST_WIFI_LOGIN_INVALID = 'wifiLoginInvalid';
export const GUEST_WIFI_TIME_ENDED = 'wifiTimeEnded';

/** Paid MoMo ticket end: fixed at purchase from package duration (logout must not shorten this). */
export function momoPaidTicketEndsAt(transaction) {
  const minutes = transaction?.package?.durationMinutes;
  const start = transaction?.sessionStart ? new Date(transaction.sessionStart) : null;
  if (start && minutes != null && minutes > 0) {
    return new Date(start.getTime() + minutes * 60_000);
  }
  return null;
}

export function momoEntitlementEndsAt(transaction) {
  const ticketEnd = momoPaidTicketEndsAt(transaction);
  if (ticketEnd) return ticketEnd;

  if (transaction?.entitlementEndsAt) return new Date(transaction.entitlementEndsAt);
  if (
    transaction?.status === 'SUCCESS' &&
    !transaction.voucherId &&
    transaction.subscriberPhone !== 'VOUCHER' &&
    transaction.amountXaf > 0 &&
    transaction.sessionEnd
  ) {
    return new Date(transaction.sessionEnd);
  }
  return null;
}

export function remainingEntitlementMinutes(endsAt, now = new Date()) {
  if (!endsAt) return 0;
  return Math.max(0, Math.ceil((new Date(endsAt).getTime() - now.getTime()) / 60000));
}

export function shouldKeepHotspotUserOnLogout(session) {
  if (!session?.hotspotUsername) return false;
  if (session.voucherId) return true;
  const endsAt = momoEntitlementEndsAt(session);
  return Boolean(endsAt && endsAt > new Date());
}

async function findPaidMomoRow(routerId, phone, pin) {
  const local = normalizeCameroonMobileLocal(phone);
  if (!local || !pin?.trim()) return null;

  return prisma.transaction.findFirst({
    where: {
      routerId,
      status: 'SUCCESS',
      voucherId: null,
      subscriberPhone: local,
      hotspotPin: String(pin).trim(),
      amountXaf: { gt: 0 },
    },
    include: { package: true },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Sign in again with the MoMo WiFi username (phone) and PIN while paid time remains.
 */
export async function performMomoWifiLogin({ router, phone, pin, deviceId, macAddress, provisionHotspotUser }) {
  const trimmedDeviceId = deviceId?.trim();
  const trimmedPin = String(pin || '').trim();
  if (!trimmedDeviceId || !phone?.trim() || trimmedPin.length < 6) {
    return { ok: false, status: 400, error: 'Phone, PIN, and deviceId are required' };
  }

  const purchase = await findPaidMomoRow(router.id, phone, trimmedPin);
  if (!purchase) {
    return { ok: false, status: 400, error: GUEST_WIFI_LOGIN_INVALID };
  }

  const now = new Date();
  const endsAt = momoEntitlementEndsAt(purchase);
  if (!endsAt || endsAt <= now) {
    return { ok: false, status: 400, error: GUEST_WIFI_TIME_ENDED };
  }

  const normalizedMac = macAddress ? normalizeMac(macAddress) : null;
  const sharedUsers = normalizeMaxSharedDevices(purchase.package.maxSharedDevices);
  const sessionActive = purchase.sessionEnd && new Date(purchase.sessionEnd) > now;

  if (sessionActive) {
    if (purchase.deviceId === trimmedDeviceId) {
      return {
        ok: true,
        message: 'Already connected',
        sessionEnd: purchase.sessionEnd,
        packageName: purchase.package.name,
        hotspotUsername: purchase.hotspotUsername,
        hotspotPin: purchase.hotspotPin,
        package: purchase.package,
        resumed: false,
      };
    }

    const policyCheck = validateAccessPolicy(router.location, {
      activeDeviceCount: 1,
      isExistingDevice: false,
      deviceLimit: purchase.package.maxSharedDevices,
    });
    if (!policyCheck.ok) {
      return { ok: false, status: 400, error: policyCheck.error };
    }

    if (sharedUsers > 1) {
      return {
        ok: true,
        message: 'Already connected',
        sessionEnd: purchase.sessionEnd,
        packageName: purchase.package.name,
        hotspotUsername: purchase.hotspotUsername,
        hotspotPin: purchase.hotspotPin,
        package: purchase.package,
        resumed: false,
      };
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const locked = await tx.transaction.findUnique({
      where: { id: purchase.id },
      include: { package: true },
    });
    if (!locked) return { blocked: 'invalid' };

    const lockedEnds = momoEntitlementEndsAt(locked);
    if (!lockedEnds || lockedEnds <= now) return { blocked: 'ended' };

    return tx.transaction.update({
      where: { id: locked.id },
      data: {
        sessionEnd: lockedEnds,
        sessionStart: locked.sessionStart ?? now,
        deviceId: trimmedDeviceId,
        subscriberMac: normalizedMac ?? locked.subscriberMac,
        kickedAt: null,
        entitlementEndsAt: lockedEnds,
      },
      include: { package: true },
    });
  });

  if (!updated || updated.blocked === 'ended') {
    return { ok: false, status: 400, error: GUEST_WIFI_TIME_ENDED };
  }
  if (updated.blocked === 'invalid') {
    return { ok: false, status: 400, error: GUEST_WIFI_LOGIN_INVALID };
  }

  const access = resolvePackageAccessLimits(updated.package);

  if (access.packageType === 'DATA_BASED') {
    if (access.sharedUsers === 1 && normalizedMac && normalizedMac !== purchase.subscriberMac) {
      await routerAccess.rebindMac({
        routerId: router.id,
        username: updated.hotspotUsername,
        macAddress: normalizedMac,
      });
    }
  } else {
    await provisionHotspotUser({
      routerId: router.id,
      location: router.location,
      pkg: updated.package,
      username: updated.hotspotUsername,
      password: updated.hotspotPin,
      macAddress: normalizedMac,
      sessionMinutes: remainingEntitlementMinutes(momoEntitlementEndsAt(updated), now),
    });
  }

  return {
    ok: true,
    message: 'WiFi login restored',
    sessionEnd: updated.sessionEnd,
    packageName: updated.package.name,
    hotspotUsername: updated.hotspotUsername,
    hotspotPin: updated.hotspotPin,
    package: updated.package,
    resumed: true,
  };
}

function isSpaiVoucherUsername(username) {
  return /^SPAI-/i.test(String(username || '').trim());
}

/**
 * Hex reports who is online (hotspot-active). Keep MoMo tickets aligned with the router:
 * kick expired paid users; refresh cloud session rows when the guest logged in on the CHR directly.
 */
export async function settleHotspotMomoLogins(router, entries) {
  for (const entry of entries) {
    const username = String(entry.username || '').trim();
    if (!username || isSpaiVoucherUsername(username)) continue;

    const phone = normalizeCameroonMobileLocal(username);
    if (!phone) continue;

    try {
      const purchase = await prisma.transaction.findFirst({
        where: {
          routerId: router.id,
          status: 'SUCCESS',
          voucherId: null,
          subscriberPhone: phone,
          hotspotUsername: phone,
          amountXaf: { gt: 0 },
        },
        include: { package: true },
        orderBy: { createdAt: 'desc' },
      });
      if (!purchase) continue;

      const now = new Date();
      const endsAt = momoEntitlementEndsAt(purchase);

      if (!endsAt || endsAt <= now) {
        await routerAccess.kickUser({
          routerId: router.id,
          username: phone,
          macAddress: entry.mac || null,
        });
        if (!purchase.routerReleasedAt) {
          await prisma.transaction.update({
            where: { id: purchase.id },
            data: { routerReleasedAt: now },
          });
        }
        continue;
      }

      const sessionActive = purchase.sessionEnd && new Date(purchase.sessionEnd) > now;
      if (sessionActive) continue;

      const mac = entry.mac ? normalizeMac(entry.mac) : null;
      await prisma.transaction.update({
        where: { id: purchase.id },
        data: {
          sessionEnd: endsAt,
          entitlementEndsAt: endsAt,
          subscriberMac: mac ?? purchase.subscriberMac,
          kickedAt: null,
        },
      });
    } catch (err) {
      logger.warn('MoMo hotspot-active reconcile failed', {
        routerId: router.id,
        username,
        error: err.message,
      });
    }
  }
}