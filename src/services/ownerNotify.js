import prisma from '../utils/prisma.js';
import { sendOwnerNotificationEmail } from './email.js';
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
    update: {},
  });
}

/**
 * Create an in-app notification and optionally email the owner.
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
}) {
  try {
    if (!ownerId || !type || !title || !body || !referenceId) {
      return null;
    }

    const prefs = await ensureNotificationPrefs(ownerId);
    const emailPrefKey = EMAIL_PREF_BY_TYPE[type];
    const willEmail = Boolean(emailPrefKey && prefs[emailPrefKey]);

    if (!prefs.inAppEnabled && !willEmail) {
      return null;
    }

    let notification = null;

    if (prefs.inAppEnabled) {
      try {
        notification = await prisma.ownerNotification.create({
          data: {
            ownerId,
            type,
            title,
            body,
            referenceId: String(referenceId),
            meta: meta ?? undefined,
          },
        });
      } catch (err) {
        if (err.code === 'P2002') {
          return null;
        }
        throw err;
      }
    } else {
      // Email-only: still claim the unique row for idempotency (already marked read)
      try {
        notification = await prisma.ownerNotification.create({
          data: {
            ownerId,
            type,
            title,
            body,
            referenceId: String(referenceId),
            meta: meta ?? undefined,
            readAt: new Date(),
          },
        });
      } catch (err) {
        if (err.code === 'P2002') {
          return null;
        }
        throw err;
      }
    }

    if (willEmail) {
      let toEmail = email;
      if (!toEmail) {
        const owner = await prisma.owner.findUnique({
          where: { id: ownerId },
          select: { email: true },
        });
        toEmail = owner?.email;
      }

      if (toEmail) {
        try {
          await sendOwnerNotificationEmail(toEmail, { title, body });
          if (notification) {
            await prisma.ownerNotification.update({
              where: { id: notification.id },
              data: { emailSentAt: new Date() },
            });
          }
        } catch (err) {
          logger.warn('Owner notification email failed', {
            ownerId,
            type,
            error: err.message,
          });
        }
      }
    }

    return notification;
  } catch (err) {
    logger.warn('notifyOwner failed', { ownerId, type, error: err.message });
    return null;
  }
}

export async function notifyPaymentReceived(transaction, { locationName } = {}) {
  if (!transaction?.id || !transaction.ownerId) return null;
  if (transaction.ownerCreditXaf <= 0 && transaction.amountXaf <= 0) return null;

  const amount = Number(transaction.amountXaf || 0);
  const credit = Number(transaction.ownerCreditXaf || 0);
  const place = locationName || 'your location';

  return notifyOwner({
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

export async function notifyWithdrawalStatus(owner, withdrawal) {
  if (!owner?.id || !withdrawal?.id) return null;

  const amount = Number(withdrawal.amountXaf || 0);
  const status = withdrawal.status;
  const approved = status === 'APPROVED';

  return notifyOwner({
    ownerId: owner.id,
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
    email: owner.email,
  });
}

export async function notifyRouterOffline(ownerId, router, locationName) {
  if (!ownerId || !router?.id) return null;

  const place = locationName || 'a location';
  return notifyOwner({
    ownerId,
    type: 'ROUTER_OFFLINE',
    title: 'Router offline',
    body: `Router "${router.name}" at ${place} went offline.`,
    referenceId: router.id,
    meta: {
      routerId: router.id,
      routerName: router.name,
      locationName: place,
    },
  });
}

export async function clearRouterOfflineNotifications(routerId) {
  if (!routerId) return;
  try {
    await prisma.ownerNotification.deleteMany({
      where: {
        type: 'ROUTER_OFFLINE',
        referenceId: routerId,
      },
    });
  } catch (err) {
    logger.warn('Failed to clear router offline notifications', {
      routerId,
      error: err.message,
    });
  }
}

export async function notifyLowWallet(owner, thresholdXaf) {
  if (!owner?.id) return null;

  const balance = Number(owner.walletBalance || 0);
  const threshold = Number(thresholdXaf ?? 5000);

  return notifyOwner({
    ownerId: owner.id,
    type: 'LOW_WALLET',
    title: 'Low wallet balance',
    body: `Your wallet balance is ${balance.toLocaleString()} XAF (threshold ${threshold.toLocaleString()} XAF).`,
    referenceId: 'low-wallet',
    meta: { balanceXaf: balance, thresholdXaf: threshold },
    email: owner.email,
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
      select: { id: true, email: true, walletBalance: true },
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
  const prefsRows = await prisma.ownerNotificationPrefs.findMany({
    select: { ownerId: true, lowWalletThresholdXaf: true },
  });

  // Also check owners without prefs yet (use default threshold)
  const ownersWithBalance = await prisma.owner.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true, email: true, walletBalance: true },
    take: 500,
  });

  const thresholdByOwner = new Map(
    prefsRows.map((p) => [p.ownerId, p.lowWalletThresholdXaf])
  );

  let notified = 0;
  for (const owner of ownersWithBalance) {
    const threshold = thresholdByOwner.get(owner.id) ?? DEFAULT_PREFS.lowWalletThresholdXaf;
    const balance = Number(owner.walletBalance || 0);

    if (balance > threshold) {
      await prisma.ownerNotification.deleteMany({
        where: {
          ownerId: owner.id,
          type: 'LOW_WALLET',
          referenceId: 'low-wallet',
        },
      });
      continue;
    }

    const result = await notifyLowWallet(owner, threshold);
    if (result) notified += 1;
  }

  return { checked: ownersWithBalance.length, notified };
}
