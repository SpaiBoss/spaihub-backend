import prisma from '../utils/prisma.js';
import * as routerAccess from './routerAccess.js';
import logger from '../utils/logger.js';
import { retryStaleDispatchedCommands } from './routerCommandService.js';
import { logMetric } from './walletLedger.js';
import { notifyRouterOffline } from './ownerNotify.js';

const TWO_MIN_MS = 2 * 60 * 1000;
const FIVE_MIN_MS = 5 * 60 * 1000;

export async function runRouterHealthJob() {
  const now = new Date();
  const twoMinAgo = new Date(now.getTime() - TWO_MIN_MS);
  const fiveMinAgo = new Date(now.getTime() - FIVE_MIN_MS);

  const degraded = await prisma.router.updateMany({
    where: {
      isActive: true,
      status: 'ONLINE',
      lastSeenAt: { lt: twoMinAgo, gte: fiveMinAgo },
    },
    data: { status: 'DEGRADED' },
  });

  const offlineWhere = {
    isActive: true,
    status: { in: ['ONLINE', 'DEGRADED'] },
    OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: fiveMinAgo } }],
  };
  const staleRouters = await prisma.router.findMany({
    where: offlineWhere,
    select: {
      id: true,
      name: true,
      lastSeenAt: true,
      location: { select: { name: true, ownerId: true, owner: { select: { status: true } } } },
    },
  });
  let offline = 0;
  for (const router of staleRouters) {
    const changed = await prisma.router.updateMany({
      where: { ...offlineWhere, id: router.id, lastSeenAt: router.lastSeenAt },
      data: { status: 'OFFLINE' },
    });
    offline += changed.count;
    if (changed.count && router.location.owner.status === 'ACTIVE') {
      await notifyRouterOffline(router.location.ownerId, router, router.location.name);
    }
  }

  const expiredSessions = await prisma.transaction.findMany({
    where: {
      status: 'SUCCESS',
      sessionEnd: { lte: now },
      kickedAt: null,
      hotspotUsername: { not: null },
    },
    select: {
      id: true,
      routerId: true,
      hotspotUsername: true,
      subscriberMac: true,
    },
  });

  for (const session of expiredSessions) {
    try {
      await routerAccess.kickUser({
        routerId: session.routerId,
        username: session.hotspotUsername,
        macAddress: session.subscriberMac,
      });
      await prisma.transaction.update({
        where: { id: session.id },
        data: { kickedAt: now },
      });
    } catch (err) {
      logMetric('kick_missed', { transactionId: session.id, error: err.message });
      logger.warn('Failed to queue kick for expired session', {
        transactionId: session.id,
        error: err.message,
      });
    }
  }

  // Voucher logout keeps the hotspot user so the guest can come back; remove it when the ticket ends.
  const endedVouchers = await prisma.voucher.findMany({
    where: {
      status: 'REDEEMED',
      entitlementEndsAt: { lte: now },
      routerReleasedAt: null,
      routerId: { not: null },
    },
    select: { id: true, code: true, routerId: true },
    take: 200,
  });

  for (const voucher of endedVouchers) {
    try {
      await routerAccess.kickUser({
        routerId: voucher.routerId,
        username: voucher.code,
      });
      await prisma.voucher.update({
        where: { id: voucher.id },
        data: { routerReleasedAt: now },
      });
    } catch (err) {
      logMetric('kick_missed', { voucherId: voucher.id, error: err.message });
      logger.warn('Failed to queue kick for ended voucher', {
        voucherId: voucher.id,
        error: err.message,
      });
    }
  }

  const endedMomo = await prisma.transaction.findMany({
    where: {
      status: 'SUCCESS',
      voucherId: null,
      subscriberPhone: { not: 'VOUCHER' },
      amountXaf: { gt: 0 },
      entitlementEndsAt: { lte: now },
      routerReleasedAt: null,
      hotspotUsername: { not: null },
    },
    select: { id: true, routerId: true, hotspotUsername: true },
    take: 200,
  });

  for (const row of endedMomo) {
    try {
      await routerAccess.kickUser({
        routerId: row.routerId,
        username: row.hotspotUsername,
      });
      await prisma.transaction.update({
        where: { id: row.id },
        data: { routerReleasedAt: now },
      });
    } catch (err) {
      logMetric('kick_missed', { transactionId: row.id, error: err.message });
      logger.warn('Failed to queue kick for ended MoMo session', {
        transactionId: row.id,
        error: err.message,
      });
    }
  }

  await retryStaleDispatchedCommands();

  if (degraded.count || offline || expiredSessions.length || endedVouchers.length || endedMomo.length) {
    logger.info('Router health job completed', {
      degraded: degraded.count,
      offline,
      expiredKicks: expiredSessions.length,
      endedVouchers: endedVouchers.length,
      endedMomo: endedMomo.length,
    });
  }
}
