import prisma from '../utils/prisma.js';
import { parseRouterHeartbeatBody } from '../utils/routerHeartbeat.js';

/**
 * @param {string} routerId
 * @param {unknown} body
 */
export async function applyRouterHeartbeat(routerId, body) {
  const now = new Date();
  const healthSnapshot = parseRouterHeartbeatBody(body);
  const data = {
    lastSeenAt: now,
    status: 'ONLINE',
    ...(healthSnapshot
      ? { healthSnapshot, healthAt: now }
      : {}),
  };
  await prisma.router.update({
    where: { id: routerId },
    data,
  });
  return { status: 'ok' };
}