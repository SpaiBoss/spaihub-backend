import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';

const EXPO_API = 'https://exp.host/--/api/v2/push';
const BATCH_SIZE = 100;
const MAX_ATTEMPTS = 6;
const LEASE_MS = 2 * 60_000;
const RECEIPT_DELAY_MS = 15 * 60_000;
const SEND_RETRY_MS = 30_000;
const KNOWN_EXPO_ERRORS = new Set(['MessageTooBig', 'MessageRateExceeded', 'MismatchSenderId', 'InvalidCredentials']);

export function isOwnerPushEnabled() {
  return process.env.EXPO_PUSH_ENABLED === 'true';
}

async function postToExpo(path, body) {
  let response;
  try {
    const accessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
    response = await fetch(`${EXPO_API}/${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { retry: true };
  }
  if (!response.ok) {
    return { retry: response.status === 429 || response.status >= 500, status: response.status };
  }
  try {
    return { data: (await response.json()).data };
  } catch {
    return {};
  }
}

function messageFor(job) {
  return {
    to: job.device.token,
    title: 'SpaiHub',
    body: 'Open SpaiHub to view your notification.',
    ttl: 3600,
    data: { type: job.notification.type, notificationId: job.notificationId },
  };
}

function keyFor(job) {
  return { notificationId: job.notificationId, deviceId: job.deviceId };
}

async function settle(job, leaseUntil, now, result, retryTransport, status) {
  const where = { ...keyFor(job), nextAttemptAt: leaseUntil };
  const code = result?.details?.error;
  if (code === 'DeviceNotRegistered') {
    // Only delete the registration used by this job (not a newer registration for the same token).
    await prisma.ownerPushDevice.deleteMany({ where: { id: job.deviceId } });
    return;
  }
  if (result?.status === 'ok' && job.ticketId) {
    await prisma.ownerPushDelivery.deleteMany({ where });
    return;
  }
  if (result?.status === 'ok' && typeof result.id === 'string' && result.id) {
    await prisma.ownerPushDelivery.updateMany({
      where,
      data: { ticketId: result.id, nextAttemptAt: new Date(+now + RECEIPT_DELAY_MS) },
    });
    return;
  }

  const rateLimited = code === 'MessageRateExceeded';
  const retryReceipt = job.ticketId && !rateLimited && (retryTransport || (!result && !status));
  const attempts = job.attempts + 1;
  if ((retryTransport || rateLimited || retryReceipt) && attempts < MAX_ATTEMPTS) {
    const delay = retryReceipt ? RECEIPT_DELAY_MS : SEND_RETRY_MS * 2 ** (attempts - 1);
    await prisma.ownerPushDelivery.updateMany({
      where,
      data: {
        attempts,
        ...(rateLimited ? { ticketId: null } : {}),
        nextAttemptAt: new Date(+now + delay),
      },
    });
    return;
  }

  await prisma.ownerPushDelivery.deleteMany({ where });
  logger.warn('Owner Expo push delivery ended without confirmation', {
    phase: job.ticketId ? 'receipt' : 'send',
    status,
    code: KNOWN_EXPO_ERRORS.has(code) ? code : undefined,
  });
}

export async function runOwnerPushDeliveryJob(now = new Date()) {
  if (!isOwnerPushEnabled()) return;

  const due = await prisma.ownerPushDelivery.findMany({
    where: { nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: 'asc' },
    take: BATCH_SIZE,
    include: {
      device: { select: { ownerId: true, token: true } },
      notification: { select: { ownerId: true, type: true, owner: { select: { status: true } } } },
    },
  });
  const leaseUntil = new Date(+now + LEASE_MS);
  const claimed = await Promise.all(due.map(async (job) => {
    const where = { ...keyFor(job), nextAttemptAt: job.nextAttemptAt };
    if (job.device.ownerId !== job.notification.ownerId || job.notification.owner.status !== 'ACTIVE') {
      await prisma.ownerPushDelivery.deleteMany({ where });
      return null;
    }
    // Re-check the active owner and claim with a compare-and-set across API replicas.
    const { count } = await prisma.ownerPushDelivery.updateMany({
      where: { ...where, notification: { owner: { status: 'ACTIVE' } } },
      data: { nextAttemptAt: leaseUntil },
    });
    return count ? job : null;
  }));
  const sends = claimed.filter((job) => job && !job.ticketId);
  const receipts = claimed.filter((job) => job?.ticketId);

  await Promise.all([
    (async () => {
      if (!sends.length) return;
      const { data, retry, status } = await postToExpo('send', sends.map(messageFor));
      const tickets = Array.isArray(data) && data.length === sends.length ? data : [];
      await Promise.all(sends.map((job, i) => settle(job, leaseUntil, now, tickets[i], retry, status)));
    })(),
    (async () => {
      if (!receipts.length) return;
      const { data, retry, status } = await postToExpo('getReceipts', { ids: receipts.map((job) => job.ticketId) });
      await Promise.all(receipts.map((job) => settle(job, leaseUntil, now, data?.[job.ticketId], retry, status)));
    })(),
  ]);
}
