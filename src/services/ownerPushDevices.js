import prisma from '../utils/prisma.js';

export function isExpoPushToken(token) {
  return typeof token === 'string' && token.length <= 255 && token.endsWith(']')
    && /^(?:ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$/.test(token);
}

export async function registerOwnerPushDevice(ownerId, token) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.ownerPushDevice.findUnique({ where: { token } });
        if (existing?.ownerId === ownerId) return;
        // A shared phone has one current owner. Replacing the registration cascades old jobs.
        if (existing) await tx.ownerPushDevice.delete({ where: { id: existing.id } });
        await tx.ownerPushDevice.create({ data: { ownerId, token } });
      });
    } catch (err) {
      if (attempt === 2 || !['P2002', 'P2025', 'P2034'].includes(err.code)) throw err;
    }
  }
}

export async function unregisterOwnerPushDevice(ownerId, token) {
  await prisma.ownerPushDevice.deleteMany({ where: { ownerId, token } });
}
