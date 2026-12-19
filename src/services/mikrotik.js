import prisma from '../utils/prisma.js';
import { resolveMacCookieMinutes } from '../utils/packageAccess.js';

/**
 * MikroTik command producers.
 *
 * @deprecated for direct use by core code. Core calls `services/routerAccess.js`, which routes
 * through the adapter registry; the `mikrotik` adapter wraps these functions. Signatures and
 * behavior are unchanged and these exports are kept for compatibility.
 */

export async function grantAccess({
  routerId,
  username,
  password,
  sessionMinutes,
  packageType = 'TIME_BASED',
  dataCapMb,
  uploadSpeedMbPerSec = 1,
  downloadSpeedMbPerSec = null,
  sharedUsers = 1,
  macCookieMinutes = null,
  macAddress = null,
}) {
  const cookieMinutes =
    macCookieMinutes != null
      ? resolveMacCookieMinutes(macCookieMinutes)
      : resolveMacCookieMinutes(sessionMinutes);

  await prisma.routerCommand.create({
    data: {
      routerId,
      type: 'GRANT_ACCESS',
      payload: {
        username,
        password,
        sessionMinutes,
        packageType,
        dataCapMb: dataCapMb ?? null,
        uploadSpeedMbPerSec,
        downloadSpeedMbPerSec,
        sharedUsers,
        macCookieMinutes: cookieMinutes,
        macAddress: macAddress || null,
      },
    },
  });
}

export async function kickUser({ routerId, username, macAddress = null, keepUser = false }) {
  await prisma.routerCommand.create({
    data: {
      routerId,
      type: 'KICK_USER',
      payload: {
        username,
        macAddress: macAddress ?? null,
        ...(keepUser ? { keepUser: true } : {}),
      },
    },
  });
}

/** Bind an existing SpaiHub hotspot user to a new MAC (single-device packages). */
export async function rebindMac({ routerId, username, macAddress }) {
  if (!routerId || !username || !macAddress) return;
  await prisma.routerCommand.create({
    data: {
      routerId,
      type: 'REBIND_MAC',
      payload: {
        username,
        macAddress,
      },
    },
  });
}

export async function queueAccessPolicyUpdate(locationId, location) {
  const routers = await prisma.router.findMany({
    where: { locationId, isActive: true },
    select: { id: true },
  });

  // Always queue remove-only anti-tether cleanup (TTL rules are never re-installed).
  await Promise.all(
    routers.map((router) =>
      prisma.routerCommand.create({
        data: {
          routerId: router.id,
          type: 'UPDATE_ACCESS_POLICY',
          payload: { enableAntiTethering: false },
        },
      })
    )
  );
}
