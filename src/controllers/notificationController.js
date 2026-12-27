import prisma from '../utils/prisma.js';
import { ensureNotificationPrefs } from '../services/ownerNotify.js';
import {
  isExpoPushToken,
  registerOwnerPushDevice,
  unregisterOwnerPushDevice,
} from '../services/ownerPushDevices.js';

async function changePushDevice(req, res, next, change) {
  const token = req.body?.token;
  if (!isExpoPushToken(token)) {
    return res.status(400).json({ error: 'A valid Expo push token is required' });
  }
  try {
    await change(req.owner.id, token);
    return res.status(204).end();
  } catch (err) {
    // Prisma error messages can include the token from the failed database operation.
    return next(new Error('Could not update push device registration'));
  }
}

export function registerPushDevice(req, res, next) {
  return changePushDevice(req, res, next, registerOwnerPushDevice);
}

export function unregisterPushDevice(req, res, next) {
  return changePushDevice(req, res, next, unregisterOwnerPushDevice);
}

function serializeNotification(n) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    referenceId: n.referenceId,
    meta: n.meta,
    readAt: n.readAt,
    createdAt: n.createdAt,
  };
}

function serializePrefs(prefs) {
  return {
    emailPayment: prefs.emailPayment,
    emailWithdrawal: prefs.emailWithdrawal,
    emailRouterOffline: prefs.emailRouterOffline,
    emailLowWallet: prefs.emailLowWallet,
    inAppEnabled: prefs.inAppEnabled,
    lowWalletThresholdXaf: prefs.lowWalletThresholdXaf,
  };
}

export async function listNotifications(req, res, next) {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
    const cursor = req.query.cursor || null;

    const notifications = await prisma.ownerNotification.findMany({
      where: {
        ownerId: req.owner.id,
        // Hide rows that were only created for email-idempotency when in-app was off
        // Still show them if in-app is on; all rows are fine to list
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1,
          }
        : {}),
    });

    const hasMore = notifications.length > limit;
    const items = hasMore ? notifications.slice(0, limit) : notifications;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    res.json({
      notifications: items.map(serializeNotification),
      nextCursor,
    });
  } catch (err) {
    next(err);
  }
}

export async function unreadNotificationCount(req, res, next) {
  try {
    const count = await prisma.ownerNotification.count({
      where: {
        ownerId: req.owner.id,
        readAt: null,
      },
    });
    res.json({ count });
  } catch (err) {
    next(err);
  }
}

export async function markNotificationRead(req, res, next) {
  try {
    const { id } = req.params;
    const updated = await prisma.ownerNotification.updateMany({
      where: { id, ownerId: req.owner.id, readAt: null },
      data: { readAt: new Date() },
    });

    if (updated.count === 0) {
      const existing = await prisma.ownerNotification.findFirst({
        where: { id, ownerId: req.owner.id },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Notification not found' });
      }
    }

    const notification = await prisma.ownerNotification.findFirst({
      where: { id, ownerId: req.owner.id },
    });

    res.json(serializeNotification(notification));
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsRead(req, res, next) {
  try {
    const result = await prisma.ownerNotification.updateMany({
      where: { ownerId: req.owner.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ updated: result.count });
  } catch (err) {
    next(err);
  }
}

export async function getNotificationPrefs(req, res, next) {
  try {
    const prefs = await ensureNotificationPrefs(req.owner.id);
    res.json(serializePrefs(prefs));
  } catch (err) {
    next(err);
  }
}

export async function updateNotificationPrefs(req, res, next) {
  try {
    await ensureNotificationPrefs(req.owner.id);

    const allowed = [
      'emailPayment',
      'emailWithdrawal',
      'emailRouterOffline',
      'emailLowWallet',
      'inAppEnabled',
      'lowWalletThresholdXaf',
    ];

    const data = {};
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      if (key === 'lowWalletThresholdXaf') {
        const value = Number(req.body[key]);
        if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
          return res.status(400).json({ error: 'lowWalletThresholdXaf must be a non-negative integer' });
        }
        data[key] = value;
      } else if (typeof req.body[key] === 'boolean') {
        data[key] = req.body[key];
      } else {
        return res.status(400).json({ error: `${key} must be a boolean` });
      }
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'No valid preference fields provided' });
    }

    const prefs = await prisma.ownerNotificationPrefs.update({
      where: { ownerId: req.owner.id },
      data,
    });

    res.json(serializePrefs(prefs));
  } catch (err) {
    next(err);
  }
}
