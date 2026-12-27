import prisma from '../utils/prisma.js';
import { sendOwnerNotificationEmail } from './email.js';
import { isOwnerPushEnabled } from './ownerExpoPush.js';
import logger from '../utils/logger.js';

const EMAIL_PREF_BY_TYPE = {
  PAYMENT_RECEIVED: 'emailPayment',
  WITHDRAWAL_STATUS: 'emailWithdrawal',
  ROUTER_OFFLINE: 'emailRouterOffline',
  LOW_WALLET: 'emailLowWallet',
};

const DEFAULT_PREFS = {
  emailPayment: true,
  emailWithdrawal: true,
  emailRouterOffline: true,
  emailLowWallet: true,
  inAppEnabled: true,
  lowWalletThresholdXaf: 5000,
};

export async function ensureNotificationPrefs(ownerId) {
  return prisma.ownerNotificationPrefs.upsert({
    where: { ownerId },
    create: { ownerId, ...DEFAULT_PREFS },
    update: { ownerId },
  });
}

async function createNotification(data, { inAppEnabled, willEmail }) {
  for (let attempt = 0; ; attempt += 1) {
    const devices = isOwnerPushEnabled()
      ? await prisma.ownerPushDevice.findMany({ where: { ownerId: data.ownerId }, select: { id: true } })
      : [];
    if (!inAppEnabled && !willEmail && devices.length === 0) return null;

    try {
      return await prisma.ownerNotification.create({
        data: {
          ...data,
          ...(!inAppEnabled ? { readAt: new Date() } : {}),
          ...(devices.length ? {
            pushDeliveries: { createMany: { data: devices.map(({ id }) => ({ deviceId: id })) } },
          } : {}),
        },
      });
    } catch (err) {
      if (err.code === 'P2002') return null;
      // Registration can change between the read and the atomic notification/outbox write.
      if (err.code !== 'P2003' || !devices.length || attempt === 2) throw err;
    }
  }
}

async function emailNotification(notification, email) {
  const { id, ownerId, type, title, body } = notification;
  try {
    const to = email || (await prisma.owner.findUnique({
      where: { id: ownerId },
      select: { email: true },
    }))?.email;
    if (!to) return;
    await sendOwnerNotificationEmail(to, { title, body });
    await prisma.ownerNotification.update({ where: { id }, data: { emailSentAt: new Date() } });
  } catch (err) {
    logger.warn('Owner notification email failed', { ownerId, type, code: err.code });
  }
}

/**
 * Create an in-app notification, enqueue Expo deliveries, and optionally email the owner.
 * Idempotent on (ownerId, type, referenceId). Never throws to callers.
 */
export async function notifyOwner({
  ownerId,
  type,
  title,
  body,
  referenceId,
  meta,
  email,
  skipEmail = false,
}) {
  try {
    if (!ownerId || !type || !title || !body || !referenceId) {
      return null;
    }

    const prefs = await ensureNotificationPrefs(ownerId);
    const emailPrefKey = EMAIL_PREF_BY_TYPE[type];
    const willEmail = Boolean(!skipEmail && emailPrefKey && prefs[emailPrefKey]);
    const notification = await createNotification({
      ownerId, type, title, body, referenceId: String(referenceId), meta: meta ?? undefined,
    }, { inAppEnabled: prefs.inAppEnabled, willEmail });
    if (notification && willEmail) await emailNotification(notification, email);
    return notification;
  } catch (err) {
    logger.warn('notifyOwner failed', { ownerId, type, code: err.code });
    return null;
  }
}

// Phase 2 adds bell and push delivery; existing transactional emails stay unchanged.
function notifyOwnerInAppAndPush(event) {
  return notifyOwner({ ...event, skipEmail: true });
}

export async function notifyPaymentReceived(transaction, { locationName } = {}) {
  if (!transaction?.id || !transaction.ownerId) return null;
  if (transaction.ownerCreditXaf <= 0 && transaction.amountXaf <= 0) return null;

  const amount = Number(transaction.amountXaf || 0);
  const credit = Number(transaction.ownerCreditXaf || 0);
  const place = locationName || 'your location';

  return notifyOwnerInAppAndPush({
    ownerId: transaction.ownerId,
    type: 'PAYMENT_RECEIVED',
    title: 'Payment received',
    body: `You received ${amount.toLocaleString()} XAF at ${place} (${credit.toLocaleString()} XAF credited to your wallet).`,
    referenceId: transaction.id,
    meta: {
      amountXaf: amount,
      ownerCreditXaf: credit,
      locationName: place,
      subscriberPhone: transaction.subscriberPhone,
    },
  });
}

export async function notifyWithdrawalStatus(withdrawal) {
  if (!withdrawal?.id || !withdrawal.ownerId || !['APPROVED', 'REJECTED'].includes(withdrawal.status)) return null;

  const amount = Number(withdrawal.amountXaf || 0);
  const status = withdrawal.status;
  const approved = status === 'APPROVED';

  return notifyOwnerInAppAndPush({
    ownerId: withdrawal.ownerId,
    type: 'WITHDRAWAL_STATUS',
    title: approved ? 'Withdrawal approved' : 'Withdrawal rejected',
    body: approved
      ? `Your withdrawal of ${amount.toLocaleString()} XAF has been sent to your Mobile Money account.`
      : `Your withdrawal of ${amount.toLocaleString()} XAF was rejected${
          withdrawal.adminNote ? `: ${withdrawal.adminNote}` : '.'
        }${withdrawal.adminNote ? ' The amount has been refunded to your wallet.' : ''}`,
    referenceId: withdrawal.id,
    meta: {
      amountXaf: amount,
      status,
      adminNote: withdrawal.adminNote || null,
    },
  });
}

export async function notifyRouterOffline(ownerId, router, locationName) {
  if (!ownerId || !router?.id) return null;

  const place = locationName || 'a location';
  return notifyOwnerInAppAndPush({
    ownerId,
    type: 'ROUTER_OFFLINE',
    title: 'Router offline',
    body: `Router "${router.name}" at ${place} went offline.`,
    // A new heartbeat gives the next outage its own identity without losing bell history.
    referenceId: `${router.id}:${router.lastSeenAt?.toISOString() ?? 'no-heartbeat'}`,
    meta: {
      routerId: router.id,
      routerName: router.name,
      locationName: place,
    },
  });
}

export async function notifyLowWallet(owner, thresholdXaf) {
  if (!owner?.id) return null;

  const balance = Number(owner.walletBalance || 0);
  const threshold = Number(thresholdXaf ?? 5000);

  return notifyOwnerInAppAndPush({
    ownerId: owner.id,
    type: 'LOW_WALLET',
    title: 'Low wallet balance',
    body: `Your wallet balance is ${balance.toLocaleString()} XAF (threshold ${threshold.toLocaleString()} XAF).`,
    referenceId: 'low-wallet',
    meta: { balanceXaf: balance, thresholdXaf: threshold },
  });
}

/**
 * If balance is above threshold, remove the low-wallet claim so it can fire again later.
 * If at or below threshold, notify (idempotent until cleared).
 */
export async function checkAndNotifyLowWallet(ownerId) {
  try {
    const owner = await prisma.owner.findUnique({
      where: { id: ownerId },
      select: { id: true, walletBalance: true },
    });
    if (!owner) return;

    const prefs = await ensureNotificationPrefs(ownerId);
    const balance = Number(owner.walletBalance || 0);
    const threshold = prefs.lowWalletThresholdXaf;

    if (balance > threshold) {
      await prisma.ownerNotification.deleteMany({
        where: {
          ownerId,
          type: 'LOW_WALLET',
          referenceId: 'low-wallet',
        },
      });
      return;
    }

    await notifyLowWallet(owner, threshold);
  } catch (err) {
    logger.warn('checkAndNotifyLowWallet failed', { ownerId, error: err.message });
  }
}

export async function runLowWalletNotificationJob() {
  let after;
  let checked = 0;
  let notified = 0;
  while (true) {
    const owners = await prisma.owner.findMany({
      where: { status: 'ACTIVE', ...(after ? { id: { gt: after } } : {}) },
      select: {
        id: true, walletBalance: true,
        notificationPrefs: { select: { lowWalletThresholdXaf: true } },
      },
      orderBy: { id: 'asc' },
      take: 500,
    });
    for (const owner of owners) {
      const threshold = owner.notificationPrefs?.lowWalletThresholdXaf ?? DEFAULT_PREFS.lowWalletThresholdXaf;
      if (Number(owner.walletBalance) > threshold) {
        await prisma.ownerNotification.deleteMany({
          where: { ownerId: owner.id, type: 'LOW_WALLET', referenceId: 'low-wallet' },
        });
      } else if (await notifyLowWallet(owner, threshold)) {
        notified += 1;
      }
    }
    checked += owners.length;
    if (owners.length < 500) break;
    after = owners.at(-1).id;
  }
  return { checked, notified };
}
