import prisma from '../utils/prisma.js';
import { recordLedgerEntry } from './walletLedger.js';
/**
 * Refund a portal promo wallet charge (admin / support). Does not re-activate subscription unless requested.
 */
export async function refundPortalPromoCharge({
  ownerId,
  locationId,
  referenceId,
  note,
  clawBackPlatformRevenue = true,
}) {
  return prisma.$transaction(async (tx) => {
    const renewal = await tx.walletLedgerEntry.findFirst({
      where: {
        ownerId,
        type: 'PORTAL_PROMO_RENEWAL',
        referenceId,
        amountXaf: { lt: 0 },
      },
    });
    if (!renewal) {
      return { ok: false, error: 'Renewal charge not found' };
    }

    const refundRef = `refund:${referenceId}`;
    const existingRefund = await tx.walletLedgerEntry.findFirst({
      where: { ownerId, type: 'PORTAL_PROMO_REFUND', referenceId: refundRef },
    });
    if (existingRefund) {
      return { ok: false, error: 'Already refunded' };
    }

    const amount = Math.abs(renewal.amountXaf);
    await tx.owner.update({
      where: { id: ownerId },
      data: { walletBalance: { increment: amount } },
    });
    await recordLedgerEntry(tx, {
      ownerId,
      type: 'PORTAL_PROMO_REFUND',
      amountXaf: amount,
      referenceId: refundRef,
      note: note || 'Portal promos subscription refund',
    });

    if (clawBackPlatformRevenue) {
      const revenueRef = `rev:${referenceId}`;
      const revenue = await tx.walletLedgerEntry.findFirst({
        where: { type: 'PORTAL_PROMO_REVENUE', referenceId: revenueRef },
      });
      if (revenue) {
        await tx.owner.update({
          where: { id: revenue.ownerId },
          data: { walletBalance: { decrement: amount } },
        });
        await recordLedgerEntry(tx, {
          ownerId: revenue.ownerId,
          type: 'ADMIN_ADJUSTMENT',
          amountXaf: -amount,
          referenceId: `claw:${revenueRef}`,
          note: `Clawback portal promo revenue (${locationId})`,
        });
      }
    }

    if (locationId) {
      await tx.locationPortalPromoSubscription.updateMany({
        where: { locationId },
        data: { status: 'CANCELLED', pastDueSince: null, retryCount: 0, nextRenewalAt: null },
      });
    }

    const owner = await tx.owner.findUnique({
      where: { id: ownerId },
      select: { walletBalance: true },
    });
    return { ok: true, refundedXaf: amount, walletBalance: Number(owner.walletBalance) };
  });
}

/** Find latest renewal reference for a location subscription period. */
export async function findLatestPortalPromoRenewalReference(ownerId, locationId) {
  const prefix = `${locationId}:`;
  const entry = await prisma.walletLedgerEntry.findFirst({
    where: {
      ownerId,
      type: 'PORTAL_PROMO_RENEWAL',
      referenceId: { startsWith: prefix },
    },
    orderBy: { createdAt: 'desc' },
  });
  return entry?.referenceId ?? null;
}