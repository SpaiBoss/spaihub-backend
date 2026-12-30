import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';
import { recordLedgerEntry } from './walletLedger.js';
import { notifyOwner } from './ownerNotify.js';
import {
  addMonths,
  ensurePlatformSettings,
  shouldRetryPastDue,
  subscriptionPriceXaf,
} from './portalPromoService.js';
import { creditPlatformPromoRevenue } from './platformPromoRevenue.js';

async function chargeLocationRenewal(tx, { location, owner, subscription, settings, periodStart, note }) {
  if (subscription.billingMode === 'COMP') {
    await tx.locationPortalPromoSubscription.update({
      where: { locationId: location.id },
      data: {
        status: 'ACTIVE',
        pastDueSince: null,
        retryCount: 0,
        currentPeriodStart: periodStart,
        nextRenewalAt: addMonths(periodStart, 1),
      },
    });
    return { ok: true, charged: false };
  }

  const price = subscriptionPriceXaf(subscription, settings);
  if (price <= 0) {
    await tx.locationPortalPromoSubscription.update({
      where: { locationId: location.id },
      data: {
        status: 'ACTIVE',
        pastDueSince: null,
        retryCount: 0,
        currentPeriodStart: periodStart,
        nextRenewalAt: addMonths(periodStart, 1),
      },
    });
    return { ok: true, charged: false };
  }

  const updated = await tx.owner.updateMany({
    where: { id: owner.id, walletBalance: { gte: price } },
    data: { walletBalance: { decrement: price } },
  });
  if (updated.count === 0) {
    return { ok: false, reason: 'insufficient' };
  }

  const referenceId = `${location.id}:${periodStart.toISOString().slice(0, 10)}`;
  const existing = await tx.walletLedgerEntry.findFirst({
    where: { ownerId: owner.id, type: 'PORTAL_PROMO_RENEWAL', referenceId },
  });
  if (!existing) {
    await recordLedgerEntry(tx, {
      ownerId: owner.id,
      type: 'PORTAL_PROMO_RENEWAL',
      amountXaf: -price,
      referenceId,
      note: note || `Portal promos — ${location.name}`,
    });
    await creditPlatformPromoRevenue(tx, {
      price,
      locationId: location.id,
      locationName: location.name,
      payerOwnerId: owner.id,
      referenceId,
    });
  }

  await tx.locationPortalPromoSubscription.update({
    where: { locationId: location.id },
    data: {
      status: 'ACTIVE',
      pastDueSince: null,
      retryCount: 0,
      currentPeriodStart: periodStart,
      nextRenewalAt: addMonths(periodStart, 1),
    },
  });

  return { ok: true, charged: true };
}

async function markPastDue(location, owner) {
  await prisma.locationPortalPromoSubscription.update({
    where: { locationId: location.id },
    data: {
      status: 'PAST_DUE',
      pastDueSince: new Date(),
      retryCount: 0,
    },
  });
  await notifyOwner({
    ownerId: owner.id,
    type: 'PORTAL_PROMO_PAUSED',
    title: 'Portal promos paused',
    body: `Add funds to your wallet to restore promos at ${location.name} (2,000 XAF/month). SpaiHub will retry automatically.`,
    referenceId: `portal-promo-pause:${location.id}`,
  });
}

export async function subscribeLocationPortalPromos(locationId, ownerId) {
  const settings = await ensurePlatformSettings();
  const location = await prisma.location.findFirst({
    where: { id: locationId, ownerId },
    include: { owner: true },
  });
  if (!location) return { ok: false, error: 'Location not found' };
  if (!location.owner.portalPromosAllowed) return { ok: false, error: 'Portal promos not allowed on this account' };

  const price = settings.defaultPriceXaf;
  const periodStart = new Date();

  return prisma.$transaction(async (tx) => {
    const sub = await tx.locationPortalPromoSubscription.upsert({
      where: { locationId },
      create: {
        locationId,
        status: 'CANCELLED',
        billingMode: 'WALLET',
      },
      update: {},
    });

    if (sub.status === 'ACTIVE' || sub.status === 'COMP') {
      return { ok: true, subscription: sub };
    }

    const charge = await chargeLocationRenewal(tx, {
      location,
      owner: location.owner,
      subscription: { ...sub, billingMode: 'WALLET', priceOverrideXaf: sub.priceOverrideXaf },
      settings,
      periodStart,
      note: `Portal promos — ${location.name} (first month)`,
    });

    if (!charge.ok) {
      return { ok: false, error: 'Insufficient wallet balance', requiredXaf: price };
    }

    const updated = await tx.locationPortalPromoSubscription.findUnique({ where: { locationId } });
    return { ok: true, subscription: updated };
  });
}

export async function cancelLocationPortalPromos(locationId, ownerId) {
  const location = await prisma.location.findFirst({ where: { id: locationId, ownerId } });
  if (!location) return { ok: false, error: 'Location not found' };

  await prisma.locationPortalPromoSubscription.upsert({
    where: { locationId },
    create: { locationId, status: 'CANCELLED' },
    update: { status: 'CANCELLED', pastDueSince: null, retryCount: 0 },
  });
  return { ok: true };
}

export async function runPortalPromoRenewalJob() {
  const settings = await ensurePlatformSettings();
  const now = new Date();

  const dueRenewals = await prisma.locationPortalPromoSubscription.findMany({
    where: {
      status: { in: ['ACTIVE'] },
      billingMode: 'WALLET',
      nextRenewalAt: { lte: now },
    },
    include: { location: { include: { owner: true } } },
  });

  for (const sub of dueRenewals) {
    try {
      await prisma.$transaction(async (tx) => {
        const periodStart = sub.nextRenewalAt || now;
        const result = await chargeLocationRenewal(tx, {
          location: sub.location,
          owner: sub.location.owner,
          subscription: sub,
          settings,
          periodStart,
          note: `Portal promos — ${sub.location.name}`,
        });
        if (!result.ok) {
          throw new Error('insufficient');
        }
      });
    } catch (err) {
      if (err.message === 'insufficient') {
        await markPastDue(sub.location, sub.location.owner);
      } else {
        logger.warn('Portal promo renewal failed', { locationId: sub.locationId, code: err.code });
      }
    }
  }

  const pastDue = await prisma.locationPortalPromoSubscription.findMany({
    where: { status: 'PAST_DUE', billingMode: 'WALLET' },
    include: { location: { include: { owner: true } } },
  });

  for (const sub of pastDue) {
    if (!shouldRetryPastDue(sub, now)) continue;
    try {
      let success = false;
      await prisma.$transaction(async (tx) => {
        const periodStart = sub.nextRenewalAt || sub.pastDueSince || now;
        const result = await chargeLocationRenewal(tx, {
          location: sub.location,
          owner: sub.location.owner,
          subscription: sub,
          settings,
          periodStart,
          note: `Portal promos — ${sub.location.name} (retry)`,
        });
        if (!result.ok) throw new Error('insufficient');
        success = true;
      });
      if (success) {
        await notifyOwner({
          ownerId: sub.location.ownerId,
          type: 'PORTAL_PROMO_ACTIVE',
          title: 'Portal promos active',
          body: `Promos at ${sub.location.name} are live again.`,
          referenceId: `portal-promo-active:${sub.locationId}:${Date.now()}`,
        });
      }
    } catch (err) {
      if (err.message === 'insufficient') {
        await prisma.locationPortalPromoSubscription.update({
          where: { locationId: sub.locationId },
          data: { retryCount: Math.min(sub.retryCount + 1, 3) },
        });
      }
    }
  }
}