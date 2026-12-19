import prisma from '../utils/prisma.js';
import * as routerAccess from './routerAccess.js';
import { shouldKeepHotspotUserOnLogout } from './momoWifiLogin.js';

/** Kick one device MAC only — session stays active for shared plans. */
export async function disconnectDeviceOnly(transaction, macAddress) {
  if (!transaction?.hotspotUsername || !transaction?.routerId) return false;

  await routerAccess.kickUser({
    routerId: transaction.routerId,
    username: transaction.hotspotUsername,
    macAddress: macAddress ?? transaction.subscriberMac,
  });

  return true;
}

/**
 * End a SpaiHub session in the database and ask the router adapter to disconnect.
 * `keepUser` disconnects the device but leaves the hotspot user on the router (voucher logout:
 * the ticket keeps running and the guest can log in again).
 * @returns {{ ended: boolean, kickResult?: object|null }}
 */
export async function endHotspotSession(transaction, options = {}) {
  if (!transaction) return { ended: false, kickResult: null };

  const keepUser = options.keepUser ?? shouldKeepHotspotUserOnLogout(transaction);
  const now = new Date();
  const alreadyEnded = transaction.sessionEnd && new Date(transaction.sessionEnd) <= now;
  let kickResult = null;

  if (transaction.hotspotUsername && transaction.routerId) {
    kickResult = await routerAccess.kickUser({
      sessionId: transaction.id,
      routerId: transaction.routerId,
      username: transaction.hotspotUsername,
      macAddress: transaction.subscriberMac,
      ...(keepUser ? { keepUser: true } : {}),
    });

    await prisma.transaction.updateMany({
      where: { id: transaction.id, kickedAt: null },
      data: { kickedAt: now },
    });
  }

  if (!alreadyEnded) {
    await prisma.transaction.update({
      where: { id: transaction.id },
      data: { sessionEnd: now },
    });
  }

  return { ended: true, kickResult };
}

export async function kickAllActiveSessionsForOwner(ownerId) {
  const now = new Date();
  const sessions = await prisma.transaction.findMany({
    where: {
      ownerId,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
      hotspotUsername: { not: null },
    },
    select: {
      id: true,
      routerId: true,
      hotspotUsername: true,
      subscriberMac: true,
      sessionEnd: true,
    },
  });

  for (const session of sessions) {
    await endHotspotSession(session);
  }

  return sessions.length;
}

export async function kickAllActiveSessionsForLocation(locationId) {
  const now = new Date();
  const sessions = await prisma.transaction.findMany({
    where: {
      locationId,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
      hotspotUsername: { not: null },
    },
    select: {
      id: true,
      routerId: true,
      hotspotUsername: true,
      subscriberMac: true,
      sessionEnd: true,
    },
  });

  for (const session of sessions) {
    await endHotspotSession(session);
  }

  return sessions.length;
}
