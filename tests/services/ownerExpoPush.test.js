import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, warn } = vi.hoisted(() => ({
  prisma: {
    ownerPushDelivery: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    ownerPushDevice: { deleteMany: vi.fn() },
  },
  warn: vi.fn(),
}));
vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));
vi.mock('../../src/utils/logger.js', () => ({ default: { warn } }));

import { runOwnerPushDeliveryJob } from '../../src/services/ownerExpoPush.js';

const now = new Date('2026-12-15T16:00:00Z');
const lease = new Date(+now + 120_000);
const makeJob = (deviceId, extra = {}) => ({
  notificationId: 'notification-1',
  deviceId,
  ticketId: null,
  attempts: 0,
  nextAttemptAt: now,
  device: { ownerId: 'owner-1', token: `ExpoPushToken[${deviceId}]` },
  notification: {
    ownerId: 'owner-1',
    type: 'PAYMENT_RECEIVED',
    owner: { status: 'ACTIVE' },
    meta: { amountXaf: 1000, subscriberPhone: '677000000' },
    body: 'Private payment details',
  },
  ...extra,
});
const send = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', send);
  vi.stubEnv('EXPO_PUSH_ENABLED', 'true');
  vi.stubEnv('EXPO_ACCESS_TOKEN', 'expo-access-secret');
  prisma.ownerPushDelivery.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('owner Expo worker', () => {
  it('only sends claimed devices with a minimal payload, and stores the ticket for receipt checks', async () => {
    prisma.ownerPushDelivery.findMany.mockResolvedValue([makeJob('a'), makeJob('b')]);
    prisma.ownerPushDelivery.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    send.mockResolvedValue(new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket-a' }] })));

    await runOwnerPushDeliveryJob(now);

    expect(send).toHaveBeenCalledTimes(1);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    expect(options.headers.Authorization).toBe('Bearer expo-access-secret');
    expect(JSON.parse(options.body)).toEqual([{
      to: 'ExpoPushToken[a]',
      title: 'SpaiHub',
      body: 'Open SpaiHub to view your notification.',
      ttl: 3600,
      data: { type: 'PAYMENT_RECEIVED', notificationId: 'notification-1' },
    }]);
    expect(prisma.ownerPushDelivery.updateMany).toHaveBeenLastCalledWith({
      where: { deviceId: 'a', notificationId: 'notification-1', nextAttemptAt: lease },
      data: { ticketId: 'ticket-a', nextAttemptAt: new Date(+now + 15 * 60_000) },
    });
  });

  it('checks receipts without resending; removes only the invalid registration and backs off on missing receipts', async () => {
    prisma.ownerPushDelivery.findMany.mockResolvedValue([
      makeJob('old-registration', { ticketId: 'gone' }),
      makeJob('b', { ticketId: 'waiting' }),
      makeJob('c', { ticketId: 'confirmed' }),
    ]);
    send.mockResolvedValue(new Response(JSON.stringify({ data: {
      gone: { status: 'error', details: { error: 'DeviceNotRegistered' } },
      confirmed: { status: 'ok' },
    } })));

    await runOwnerPushDeliveryJob(now);

    const [url, options] = send.mock.calls[0];
    expect(send).toHaveBeenCalledTimes(1);
    expect(url).toMatch(/\/getReceipts$/);
    expect(JSON.parse(options.body)).toEqual({ ids: ['gone', 'waiting', 'confirmed'] });
    expect(prisma.ownerPushDevice.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { id: 'old-registration' } });
    expect(prisma.ownerPushDelivery.updateMany).toHaveBeenCalledWith({
      where: { deviceId: 'b', notificationId: 'notification-1', nextAttemptAt: lease },
      data: { attempts: 1, nextAttemptAt: new Date(+now + 15 * 60_000) },
    });
    expect(prisma.ownerPushDelivery.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { deviceId: 'c', notificationId: 'notification-1', nextAttemptAt: lease },
    });
  });

  it.each([429, 503, null])('retries transient transport failures (%s) and stops at the limit', async (status) => {
    prisma.ownerPushDelivery.findMany.mockResolvedValue([makeJob('retry'), makeJob('exhausted', { attempts: 5 })]);
    if (status) send.mockResolvedValue(new Response(null, { status }));
    else send.mockRejectedValue(new Error('ExpoPushToken[not-for-logs]'));

    await runOwnerPushDeliveryJob(now);

    expect(prisma.ownerPushDelivery.updateMany).toHaveBeenCalledWith({
      where: { deviceId: 'retry', notificationId: 'notification-1', nextAttemptAt: lease },
      data: { attempts: 1, nextAttemptAt: new Date(+now + 30_000) },
    });
    expect(prisma.ownerPushDelivery.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { deviceId: 'exhausted', notificationId: 'notification-1', nextAttemptAt: lease },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('not-for-logs');
  });

  it('handles invalid tokens and permanent errors from the send tickets individually', async () => {
    prisma.ownerPushDelivery.findMany.mockResolvedValue([makeJob('invalid'), makeJob('permanent'), makeJob('throttle')]);
    send.mockResolvedValue(new Response(JSON.stringify({ data: [
      { status: 'error', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', details: { error: 'InvalidCredentials' } },
      { status: 'error', details: { error: 'MessageRateExceeded' } },
    ] })));

    await runOwnerPushDeliveryJob(now);

    expect(prisma.ownerPushDevice.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { id: 'invalid' } });
    expect(prisma.ownerPushDelivery.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { deviceId: 'permanent', notificationId: 'notification-1', nextAttemptAt: lease },
    });
    expect(prisma.ownerPushDelivery.updateMany).toHaveBeenCalledWith({
      where: { deviceId: 'throttle', notificationId: 'notification-1', nextAttemptAt: lease },
      data: { attempts: 1, ticketId: null, nextAttemptAt: new Date(+now + 30_000) },
    });
  });

  it('never sends jobs for an inactive owner or a device owned by another account', async () => {
    prisma.ownerPushDelivery.findMany.mockResolvedValue([
      makeJob('other', { device: { ownerId: 'owner-2' } }),
      makeJob('suspended', { notification: { ownerId: 'owner-1', owner: { status: 'SUSPENDED' } } }),
    ]);
    await runOwnerPushDeliveryJob(now);
    expect(prisma.ownerPushDelivery.deleteMany).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not contact Expo or query the queue while disabled', async () => {
    vi.stubEnv('EXPO_PUSH_ENABLED', 'false');
    await runOwnerPushDeliveryJob(now);
    expect(prisma.ownerPushDelivery.findMany).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
