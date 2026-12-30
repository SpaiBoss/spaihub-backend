import logger from '../utils/logger.js';
import { recordLedgerEntry } from './walletLedger.js';

export async function resolvePlatformPromoRevenueOwnerId(tx) {
  const id = process.env.PLATFORM_PROMO_REVENUE_OWNER_ID?.trim();
  if (id) return id;
  const email = process.env.PLATFORM_PROMO_REVENUE_OWNER_EMAIL?.trim()?.toLowerCase();
  if (!email) return null;
  const owner = await tx.owner.findUnique({ where: { email }, select: { id: true } });
  return owner?.id ?? null;
}

/**
 * Credit platform operator wallet when an owner pays for portal promos (paired with PORTAL_PROMO_RENEWAL debit).
 */
export async function creditPlatformPromoRevenue(
  tx,
  { price, locationId, locationName, payerOwnerId, referenceId }
) {
  if (price <= 0) return { credited: false, reason: 'zero_price' };

  const revenueOwnerId = await resolvePlatformPromoRevenueOwnerId(tx);
  if (!revenueOwnerId) {
    logger.warn('portal_promo_revenue_skipped', {
      reason: 'PLATFORM_PROMO_REVENUE_OWNER_ID or PLATFORM_PROMO_REVENUE_OWNER_EMAIL not set',
      locationId,
      price,
    });
    return { credited: false, reason: 'not_configured' };
  }
  if (revenueOwnerId === payerOwnerId) {
    return { credited: false, reason: 'same_owner' };
  }

  const revenueRef = `rev:${referenceId}`;
  const existing = await tx.walletLedgerEntry.findFirst({
    where: { ownerId: revenueOwnerId, type: 'PORTAL_PROMO_REVENUE', referenceId: revenueRef },
  });
  if (existing) return { credited: false, reason: 'duplicate' };

  await tx.owner.update({
    where: { id: revenueOwnerId },
    data: { walletBalance: { increment: price } },
  });
  await recordLedgerEntry(tx, {
    ownerId: revenueOwnerId,
    type: 'PORTAL_PROMO_REVENUE',
    amountXaf: price,
    referenceId: revenueRef,
    note: `Portal promos subscription — ${locationName}`,
  });

  return { credited: true, revenueOwnerId };
}