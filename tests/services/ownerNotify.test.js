import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { prisma, sendEmail } = vi.hoisted(() => ({
  prisma: {
    ownerNotificationPrefs: { upsert: vi.fn() },
    ownerPushDevice: { findMany: vi.fn() },
    ownerNotification: { create: vi.fn(), deleteMany: vi.fn() },
    owner: { findMany: vi.fn() },
  },
  sendEmail: vi.fn(),
}));
vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));
vi.mock('../../src/services/email.js', () => ({ sendOwnerNotificationEmail: sendEmail }));

import {
  notifyLowWallet,
  notifyPaymentReceived,
  notifyRouterOffline,
  notifyWithdrawalStatus,
  runLowWalletNotificationJob,
} from '../../src/services/ownerNotify.js';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('EXPO_PUSH_ENABLED', 'true');
  prisma.ownerNotificationPrefs.upsert.mockResolvedValue({ inAppEnabled: true });
  prisma.ownerPushDevice.findMany.mockResolvedValue([{ id: 'device-a' }, { id: 'device-b' }]);
  prisma.ownerNotification.create.mockImplementation(async ({ data }) => ({ id: 'notification', ...data }));
});
afterEach(() => vi.unstubAllEnvs());

it('queues each supported event for only the owner’s devices in the same notification write', async () => {
  await notifyPaymentReceived({ id: 'payment', ownerId: 'owner', amountXaf: 100, ownerCreditXaf: 90 });
  await notifyWithdrawalStatus({ id: 'withdrawal', ownerId: 'owner', status: 'APPROVED' });
  await notifyRouterOffline('owner', { id: 'router', lastSeenAt: new Date('2026-12-15T16:00:00Z') });
  await notifyLowWallet({ id: 'owner', walletBalance: 1000 }, 5000);
  expect(prisma.ownerPushDevice.findMany).toHaveBeenCalledWith({ where: { ownerId: 'owner' }, select: { id: true } });
  expect(prisma.ownerNotification.create.mock.calls.map(([{ data }]) => [data.type, data.referenceId])).toEqual([
    ['PAYMENT_RECEIVED', 'payment'],
    ['WITHDRAWAL_STATUS', 'withdrawal'],
    ['ROUTER_OFFLINE', 'router:2026-12-15T16:00:00.000Z'],
    ['LOW_WALLET', 'low-wallet'],
  ]);
  for (const [{ data }] of prisma.ownerNotification.create.mock.calls) {
    expect(data.pushDeliveries).toEqual({ createMany: { data: [{ deviceId: 'device-a' }, { deviceId: 'device-b' }] } });
  }
});

it('does not requeue an event that loses the unique notification claim', async () => {
  prisma.ownerNotification.create.mockRejectedValueOnce({ code: 'P2002' });
  await expect(notifyLowWallet({ id: 'owner' }, 5000)).resolves.toBeNull();
  expect(prisma.ownerNotification.create).toHaveBeenCalledTimes(1);
  expect(sendEmail).not.toHaveBeenCalled();
});

it('retries the atomic write with current registrations if a device disappears', async () => {
  prisma.ownerNotification.create.mockRejectedValueOnce({ code: 'P2003' });
  prisma.ownerPushDevice.findMany.mockResolvedValueOnce([{ id: 'old' }]).mockResolvedValueOnce([{ id: 'new' }]);
  await expect(notifyLowWallet({ id: 'owner' }, 5000)).resolves.not.toBeNull();
  expect(prisma.ownerNotification.create.mock.calls[1][0].data.pushDeliveries).toEqual({
    createMany: { data: [{ deviceId: 'new' }] },
  });
});

it('allows opted-in push without an unread bell item or a duplicate withdrawal email', async () => {
  prisma.ownerNotificationPrefs.upsert.mockResolvedValue({ inAppEnabled: false, emailWithdrawal: true });
  await notifyWithdrawalStatus({ id: 'withdrawal', ownerId: 'owner', status: 'REJECTED' });
  expect(prisma.ownerNotification.create.mock.calls[0][0].data).toMatchObject({
    type: 'WITHDRAWAL_STATUS', readAt: expect.any(Date), pushDeliveries: expect.any(Object),
  });
  expect(sendEmail).not.toHaveBeenCalled();
});

it('continues creating bell notifications when Expo is disabled', async () => {
  vi.stubEnv('EXPO_PUSH_ENABLED', 'false');
  await notifyPaymentReceived({ id: 'payment', ownerId: 'owner', amountXaf: 100 });
  expect(prisma.ownerNotification.create.mock.calls[0][0].data).not.toHaveProperty('pushDeliveries');
  expect(prisma.ownerPushDevice.findMany).not.toHaveBeenCalled();
});

it('rearms the low-wallet alert only once the owner is above their threshold', async () => {
  prisma.owner.findMany.mockResolvedValue([
    { id: 'at-threshold', walletBalance: 2500, notificationPrefs: { lowWalletThresholdXaf: 2500 } },
    { id: 'recovered', walletBalance: 5500 },
  ]);
  expect(await runLowWalletNotificationJob()).toEqual({ checked: 2, notified: 1 });
  expect(prisma.ownerNotification.create.mock.calls[0][0].data.ownerId).toBe('at-threshold');
  expect(prisma.ownerNotification.deleteMany).toHaveBeenCalledExactlyOnceWith({
    where: { ownerId: 'recovered', type: 'LOW_WALLET', referenceId: 'low-wallet' },
  });
});
