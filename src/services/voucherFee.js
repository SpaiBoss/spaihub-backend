import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';
import { getOwnerAvailableXaf } from './contributorReserve.js';
import { recordLedgerEntry } from './walletLedger.js';
import { kickUser } from './routerAccess.js';
import { platformFeeXafFromFace, resolvePlatformFeePercent } from '../utils/platformConfig.js';

export const VOUCHER_FINE_XAF = 10000;
export const GUEST_VOUCHER_BLOCKED = 'voucherAskStaff';

export function voucherPlatformFeeXaf(faceValue, feePercent) {
  return platformFeeXafFromFace(faceValue, feePercent);
}

export const GUEST_VOUCHER_TIME_ENDED = 'voucherTimeEnded';

function isFeeBearing(txRow) {
  return Number(txRow.amountXaf) > 0 || Number(txRow.platformFeeXaf) > 0;
}

/**
 * When the ticket's time runs out. Vouchers redeemed before entitlementEndsAt existed fall back
 * to first use plus package duration. Null means the ticket has no time left to resume.
 */
export function voucherEntitlementEndsAt(voucher) {
  if (voucher?.entitlementEndsAt) return new Date(voucher.entitlementEndsAt);
  if (voucher?.status !== 'REDEEMED' || !voucher.redeemedAt) return null;
  const minutes = Number(voucher.package?.durationMinutes) || 0;
  return new Date(new Date(voucher.redeemedAt).getTime() + minutes * 60 * 1000);
}

export function remainingVoucherMinutes(endsAt, now = new Date()) {
  if (!endsAt) return 0;
  return Math.max(0, Math.ceil((new Date(endsAt).getTime() - now.getTime()) / 60000));
}

/**
 * Insert one session row for a voucher use. The first non-legacy use debits the platform fee
 * from the withdrawable wallet and starts the ticket clock. Later rows (extra devices, resume
 * after logout) get a zero-value row that ends with the ticket, not a fresh package duration.
 * Legacy redeems (already REDEEMED, no fee row) are not charged.
 *
 * `resume` continues a ticket that already ran; it is allowed while vouchers are suspended.
 *
 * @returns {{ ok: true, charged: boolean, firstUse: boolean, sessionEnd: Date }
 *   | { ok: false, blocked: 'disabled' | 'short' | 'ended' }}
 */
export async function recordVoucherUse(tx, {
  voucher,
  ownerId,
  locationId,
  routerId,
  subscriberMac = null,
  deviceId = null,
  hotspotUsername,
  hotspotPin,
  sessionStart,
  sessionEnd,
  macBindCount = 0,
  resume = false,
}) {
  const firstUse = voucher.status === 'UNUSED';

  const owner = await tx.owner.findUnique({
    where: { id: ownerId },
    select: { vouchersEnabled: true, platformFeePercent: true },
  });

  if (!resume || firstUse) {
    if (!owner?.vouchersEnabled) {
      return { ok: false, blocked: 'disabled' };
    }
  }

  const rowEnd = firstUse ? sessionEnd : voucherEntitlementEndsAt(voucher);
  if (!rowEnd || rowEnd <= sessionStart) {
    return { ok: false, blocked: 'ended' };
  }

  const prior = await tx.transaction.findMany({
    where: { voucherId: voucher.id, status: 'SUCCESS' },
    select: { amountXaf: true, platformFeeXaf: true },
  });
  const alreadyCharged = prior.some(isFeeBearing);
  const legacyRedeem = voucher.status === 'REDEEMED' && !alreadyCharged;

  let amountXaf = 0;
  let platformFeeXaf = 0;

  if (!alreadyCharged && !legacyRedeem) {
    const face = voucher.faceValueXaf ?? voucher.package?.priceXaf ?? 0;
    amountXaf = Math.max(0, Math.floor(Number(face) || 0));
    platformFeeXaf = voucherPlatformFeeXaf(amountXaf, resolvePlatformFeePercent(owner));
    if (voucher.faceValueXaf == null && amountXaf > 0) {
      await tx.voucher.update({
        where: { id: voucher.id },
        data: { faceValueXaf: amountXaf },
      });
    }
    const availability = await getOwnerAvailableXaf(ownerId, tx);
    if (availability.availableXaf < platformFeeXaf) {
      return { ok: false, blocked: 'short' };
    }
    if (platformFeeXaf > 0) {
      await tx.owner.update({
        where: { id: ownerId },
        data: { walletBalance: { decrement: platformFeeXaf } },
      });
      await recordLedgerEntry(tx, {
        ownerId,
        type: 'VOUCHER_PLATFORM_FEE',
        amountXaf: -platformFeeXaf,
        referenceId: voucher.id,
        note: `Voucher fee ${voucher.code}`,
      });
    }
  }

  await tx.transaction.create({
    data: {
      ownerId,
      locationId,
      routerId,
      packageId: voucher.packageId,
      voucherId: voucher.id,
      subscriberPhone: 'VOUCHER',
      subscriberMac,
      deviceId,
      hotspotUsername,
      hotspotPin,
      amountXaf,
      platformFeeXaf,
      ownerCreditXaf: 0,
      status: 'SUCCESS',
      sessionStart,
      sessionEnd: rowEnd,
      macBindCount,
    },
  });

  await tx.voucher.update({
    where: { id: voucher.id },
    data: {
      status: 'REDEEMED',
      redeemedAt: voucher.redeemedAt ?? sessionStart,
      entitlementEndsAt: rowEnd,
      redeemedMac: subscriberMac ?? voucher.redeemedMac,
      routerId,
    },
  });

  return { ok: true, charged: amountXaf > 0 || platformFeeXaf > 0, firstUse, sessionEnd: rowEnd };
}

async function hasActiveRow(db, voucherId, now) {
  const active = await db.transaction.findFirst({
    where: { voucherId, status: 'SUCCESS', sessionEnd: { gt: now } },
    select: { id: true },
  });
  return Boolean(active);
}

async function hasFeeRow(db, voucherId) {
  const prior = await db.transaction.findMany({
    where: { voucherId, status: 'SUCCESS' },
    select: { amountXaf: true, platformFeeXaf: true },
  });
  return prior.some(isFeeBearing);
}

/**
 * A used ticket is online on the router with no live session row (the guest logged back in on
 * the Hex after logout). Record a zero-fee row while time remains; disconnect it once time ends.
 */
async function reconcileRedeemedVoucher(router, voucher, entry, username) {
  const now = new Date();
  if (await hasActiveRow(prisma, voucher.id, now)) return;

  const endsAt = voucherEntitlementEndsAt(voucher);
  if (!endsAt) return;

  if (endsAt <= now) {
    await kickUser({ routerId: router.id, username, macAddress: null });
    await prisma.voucher.update({
      where: { id: voucher.id },
      data: { routerReleasedAt: now },
    });
    return;
  }

  await prisma.$transaction(
    async (tx) => {
      const locked = await tx.voucher.findUnique({
        where: { id: voucher.id },
        include: { package: true },
      });
      if (!locked || locked.status !== 'REDEEMED') return null;
      if (await hasActiveRow(tx, locked.id, now)) return null;
      return recordVoucherUse(tx, {
        voucher: locked,
        ownerId: router.location.ownerId,
        locationId: router.locationId,
        routerId: router.id,
        subscriberMac: entry.mac || null,
        deviceId: entry.mac ? `router:${entry.mac}` : `router:${username}`,
        hotspotUsername: locked.code,
        hotspotPin: locked.pin,
        sessionStart: now,
        sessionEnd: endsAt,
        resume: true,
      });
    },
    { isolationLevel: 'Serializable' }
  );
}

/** Charge a voucher that logged in on the router, or disconnect it when the fee cannot be taken. */
export async function settleHotspotVoucherLogins(router, entries) {
  for (const entry of entries) {
    const username = String(entry.username || '').trim();
    if (!username) continue;
    try {
      const voucher = await prisma.voucher.findFirst({
        where: { code: username, locationId: router.locationId },
        include: { package: true },
      });
      if (!voucher || voucher.status === 'REVOKED' || voucher.status === 'EXPIRED') continue;
      if (voucher.status === 'REDEEMED') {
        await reconcileRedeemedVoucher(router, voucher, entry, username);
        continue;
      }
      if (await hasFeeRow(prisma, voucher.id)) continue;

      const now = new Date();
      const sessionEnd = new Date(now.getTime() + (voucher.package?.durationMinutes || 0) * 60 * 1000);
      const result = await prisma.$transaction(
        async (tx) => {
          const locked = await tx.voucher.findUnique({
            where: { id: voucher.id },
            include: { package: true },
          });
          if (!locked || locked.status === 'REVOKED' || locked.status === 'EXPIRED') return { skip: true };
          if (await hasFeeRow(tx, locked.id)) return { skip: true };
          if (locked.status === 'REDEEMED') return { skip: true };
          return recordVoucherUse(tx, {
            voucher: locked,
            ownerId: router.location.ownerId,
            locationId: router.locationId,
            routerId: router.id,
            subscriberMac: entry.mac || null,
            deviceId: entry.mac ? `router:${entry.mac}` : `router:${username}`,
            hotspotUsername: locked.code,
            hotspotPin: locked.pin,
            sessionStart: now,
            sessionEnd,
          });
        },
        { isolationLevel: 'Serializable' }
      );

      if (result && result.ok === false) {
        await kickUser({
          routerId: router.id,
          username,
          macAddress: entry.mac || null,
        });
      }
    } catch (err) {
      logger.warn('Voucher fee from hotspot-active failed', {
        routerId: router.id,
        username,
        error: err.message,
      });
    }
  }
}
