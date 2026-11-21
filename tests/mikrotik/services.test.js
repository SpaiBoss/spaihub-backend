import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    routerCommand: {
      create: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    router: {
      findMany: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn().mockResolvedValue({ adapterType: 'mikrotik', capabilities: null }),
    },
    transaction: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { prisma } = mocks;

import * as mikrotik from '../../src/services/mikrotik.js';
import {
  fetchPendingCommands,
  acknowledgeCommands,
  retryStaleDispatchedCommands,
  countDeadLetterCommands,
} from '../../src/services/routerCommandService.js';
import { endHotspotSession, disconnectDeviceOnly } from '../../src/services/sessionLifecycle.js';
import { reportHotspotActive } from '../../src/controllers/sessionController.js';
import { completePaidSession } from '../../src/services/session.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('mikrotik.js command producers', () => {
  it('grantAccess queues a GRANT_ACCESS command with the exact payload', async () => {
    await mikrotik.grantAccess({
      routerId: 'r1',
      username: '677123456',
      password: '123456',
      sessionMinutes: 60,
      packageType: 'DATA_BASED',
      dataCapMb: 500,
      uploadSpeedMbPerSec: 2,
      downloadSpeedMbPerSec: 3,
      sharedUsers: 2,
      macAddress: 'AA:BB',
    });
    expect(prisma.routerCommand.create).toHaveBeenCalledTimes(1);
    expect(prisma.routerCommand.create.mock.calls[0][0]).toEqual({
      data: {
        routerId: 'r1',
        type: 'GRANT_ACCESS',
        payload: {
          username: '677123456',
          password: '123456',
          sessionMinutes: 60,
          packageType: 'DATA_BASED',
          dataCapMb: 500,
          uploadSpeedMbPerSec: 2,
          downloadSpeedMbPerSec: 3,
          sharedUsers: 2,
          macCookieMinutes: 60,
          macAddress: 'AA:BB',
        },
      },
    });
  });

  it('grantAccess defaults', async () => {
    await mikrotik.grantAccess({ routerId: 'r1', username: 'u', password: 'p', sessionMinutes: 120 });
    const { payload } = prisma.routerCommand.create.mock.calls[0][0].data;
    expect(payload).toEqual({
      username: 'u',
      password: 'p',
      sessionMinutes: 120,
      packageType: 'TIME_BASED',
      dataCapMb: null,
      uploadSpeedMbPerSec: 1,
      downloadSpeedMbPerSec: null,
      sharedUsers: 1,
      macCookieMinutes: 120,
      macAddress: null,
    });
  });

  it('kickUser', async () => {
    await mikrotik.kickUser({ routerId: 'r1', username: 'u' });
    expect(prisma.routerCommand.create.mock.calls[0][0]).toEqual({
      data: { routerId: 'r1', type: 'KICK_USER', payload: { username: 'u', macAddress: null } },
    });
  });

  it('rebindMac is a no-op when an argument is missing', async () => {
    await mikrotik.rebindMac({ routerId: 'r1', username: 'u' });
    expect(prisma.routerCommand.create).not.toHaveBeenCalled();
    await mikrotik.rebindMac({ routerId: 'r1', username: 'u', macAddress: 'AA' });
    expect(prisma.routerCommand.create.mock.calls[0][0]).toEqual({
      data: { routerId: 'r1', type: 'REBIND_MAC', payload: { username: 'u', macAddress: 'AA' } },
    });
  });

  it('queueAccessPolicyUpdate always sends enableAntiTethering=false to every active router', async () => {
    prisma.router.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await mikrotik.queueAccessPolicyUpdate('loc1', { allowHotspotSharing: true });
    expect(prisma.router.findMany).toHaveBeenCalledWith({
      where: { locationId: 'loc1', isActive: true },
      select: { id: true },
    });
    expect(prisma.routerCommand.create).toHaveBeenCalledTimes(2);
    for (const call of prisma.routerCommand.create.mock.calls) {
      expect(call[0].data.type).toBe('UPDATE_ACCESS_POLICY');
      expect(call[0].data.payload).toEqual({ enableAntiTethering: false });
    }
  });
});

describe('routerCommandService state machine', () => {
  it('fetchPendingCommands marks the batch DISPATCHED and increments attempts', async () => {
    prisma.routerCommand.findMany.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);
    const out = await fetchPendingCommands('r1');
    expect(out).toHaveLength(2);
    expect(prisma.routerCommand.findMany).toHaveBeenCalledWith({
      where: {
        routerId: 'r1',
        status: { in: ['PENDING', 'FAILED', 'DISPATCHED'] },
        attempts: { lt: 3 },
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    const update = prisma.routerCommand.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({ id: { in: ['c1', 'c2'] } });
    expect(update.data.status).toBe('DISPATCHED');
    expect(update.data.attempts).toEqual({ increment: 1 });
    expect(update.data.dispatchedAt).toBeInstanceOf(Date);
  });

  it('fetchPendingCommands does nothing when the queue is empty', async () => {
    prisma.routerCommand.findMany.mockResolvedValue([]);
    expect(await fetchPendingCommands('r1')).toEqual([]);
    expect(prisma.routerCommand.updateMany).not.toHaveBeenCalled();
  });

  it('acknowledge success', async () => {
    prisma.routerCommand.updateMany.mockResolvedValue({ count: 2 });
    expect(await acknowledgeCommands('r1', { success: true })).toBe(2);
    const call = prisma.routerCommand.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ routerId: 'r1', status: 'DISPATCHED' });
    expect(call.data).toMatchObject({ status: 'ACKNOWLEDGED', executed: true, lastError: null });
  });

  it('acknowledge success scoped to command ids', async () => {
    prisma.routerCommand.updateMany.mockResolvedValue({ count: 1 });
    await acknowledgeCommands('r1', { success: true, commandIds: ['c1'] });
    expect(prisma.routerCommand.updateMany.mock.calls[0][0].where).toEqual({
      routerId: 'r1',
      status: 'DISPATCHED',
      id: { in: ['c1'] },
    });
  });

  it('acknowledge failure marks FAILED then dead-letters exhausted attempts', async () => {
    prisma.routerCommand.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    expect(await acknowledgeCommands('r1', { success: false, error: 'boom' })).toBe(1);
    const [failed, dead] = prisma.routerCommand.updateMany.mock.calls.map((c) => c[0]);
    expect(failed.data).toEqual({ status: 'FAILED', lastError: 'boom' });
    expect(dead.where).toEqual({ routerId: 'r1', status: 'FAILED', attempts: { gte: 3 } });
    expect(dead.data).toEqual({ status: 'DEAD_LETTER' });
  });

  it('acknowledge failure default message', async () => {
    prisma.routerCommand.updateMany.mockResolvedValue({ count: 0 });
    await acknowledgeCommands('r1', { success: false });
    expect(prisma.routerCommand.updateMany.mock.calls[0][0].data.lastError).toBe(
      'Router reported import failure'
    );
  });

  it('retryStaleDispatchedCommands re-queues stale rows', async () => {
    prisma.routerCommand.findMany.mockResolvedValue([{ id: 's1' }]);
    expect(await retryStaleDispatchedCommands()).toBe(1);
    expect(prisma.routerCommand.updateMany.mock.calls[0][0]).toEqual({
      where: { id: { in: ['s1'] } },
      data: { status: 'PENDING', lastError: 'Ack timeout — retrying' },
    });
  });

  it('retryStaleDispatchedCommands with nothing stale', async () => {
    prisma.routerCommand.findMany.mockResolvedValue([]);
    expect(await retryStaleDispatchedCommands()).toBe(0);
    expect(prisma.routerCommand.updateMany).not.toHaveBeenCalled();
  });

  it('countDeadLetterCommands', async () => {
    prisma.routerCommand.count.mockResolvedValue(4);
    expect(await countDeadLetterCommands(1)).toBe(4);
    expect(prisma.routerCommand.count.mock.calls[0][0].where.status).toBe('DEAD_LETTER');
  });
});

describe('session lifecycle', () => {
  it('endHotspotSession queues a kick, stamps kickedAt, and ends the DB session', async () => {
    const future = new Date(Date.now() + 60_000);
    const tx = {
      id: 't1',
      routerId: 'r1',
      hotspotUsername: '677123456',
      subscriberMac: 'AA:BB',
      sessionEnd: future,
    };
    const ended = await endHotspotSession(tx);
    expect(ended).toMatchObject({ ended: true, kickResult: expect.any(Object) });
    expect(prisma.routerCommand.create.mock.calls[0][0].data).toEqual({
      routerId: 'r1',
      type: 'KICK_USER',
      payload: { username: '677123456', macAddress: 'AA:BB' },
    });
    expect(prisma.transaction.updateMany.mock.calls[0][0].where).toEqual({ id: 't1', kickedAt: null });
    expect(prisma.transaction.update.mock.calls[0][0].where).toEqual({ id: 't1' });
    expect(prisma.transaction.update.mock.calls[0][0].data.sessionEnd).toBeInstanceOf(Date);
  });

  it('endHotspotSession on an already-expired session does not rewrite sessionEnd', async () => {
    const past = new Date(Date.now() - 60_000);
    await endHotspotSession({ id: 't1', routerId: 'r1', hotspotUsername: 'u', sessionEnd: past });
    expect(prisma.transaction.update).not.toHaveBeenCalled();
    expect(prisma.routerCommand.create).toHaveBeenCalledTimes(1);
  });

  it('endHotspotSession returns false without a transaction', async () => {
    expect(await endHotspotSession(null)).toEqual({ ended: false, kickResult: null });
  });

  it('disconnectDeviceOnly kicks one mac and leaves the session open', async () => {
    const ok = await disconnectDeviceOnly(
      { hotspotUsername: 'u', routerId: 'r1', subscriberMac: 'AA' },
      'BB'
    );
    expect(ok).toBe(true);
    expect(prisma.routerCommand.create.mock.calls[0][0].data.payload).toEqual({
      username: 'u',
      macAddress: 'BB',
    });
    expect(prisma.transaction.update).not.toHaveBeenCalled();
  });

  it('disconnectDeviceOnly without credentials does nothing', async () => {
    expect(await disconnectDeviceOnly({ routerId: 'r1' }, 'BB')).toBe(false);
    expect(prisma.routerCommand.create).not.toHaveBeenCalled();
  });
});

describe('hotspot-active report parsing', () => {
  function run(body) {
    const res = { json: vi.fn() };
    return reportHotspotActive({ body, router: { id: 'r1' } }, res, vi.fn()).then(() => res);
  }

  it('parses username,mac pairs separated by ;', async () => {
    const res = await run('677111111,AA:BB:CC:DD:EE:01;677222222,AA:BB:CC:DD:EE:02;');
    expect(prisma.router.update.mock.calls[0][0].data.hotspotActiveSnapshot).toEqual([
      { username: '677111111', mac: 'AA:BB:CC:DD:EE:01' },
      { username: '677222222', mac: 'AA:BB:CC:DD:EE:02' },
    ]);
    expect(prisma.router.update.mock.calls[0][0].data.status).toBe('ONLINE');
    expect(res.json).toHaveBeenCalledWith({ status: 'ok', count: 2 });
  });

  it('accepts newline separators, buffers, and skips junk', async () => {
    await run(Buffer.from('u1,m1\nu2,\n,nomac\nbad\n'));
    expect(prisma.router.update.mock.calls[0][0].data.hotspotActiveSnapshot).toEqual([
      { username: 'u1', mac: 'm1' },
      { username: 'u2', mac: null },
    ]);
  });

  it('empty body stores an empty snapshot', async () => {
    const res = await run('');
    expect(prisma.router.update.mock.calls[0][0].data.hotspotActiveSnapshot).toEqual([]);
    expect(res.json).toHaveBeenCalledWith({ status: 'ok', count: 0 });
  });
});

describe('completePaidSession (payment to grant)', () => {
  function makeTx() {
    return {
      transaction: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      owner: {
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({ walletBalance: 100 }),
      },
      walletLedgerEntry: { create: vi.fn() },
      router: {
        findUnique: vi.fn().mockResolvedValue({ adapterType: 'mikrotik', capabilities: null }),
      },
    };
  }

  const transaction = {
    id: 't1',
    ownerId: 'o1',
    subscriberPhone: '677123456',
    subscriberMac: 'AA:BB',
    ownerCreditXaf: 98,
    campayReference: 'ref1',
  };

  it('claims the transaction, credits the owner, and queues one GRANT_ACCESS', async () => {
    const tx = makeTx();
    const pkg = { type: 'TIME_BASED', durationMinutes: 60, uploadSpeedMbPerSec: 1, maxSharedDevices: 1, dataCapMb: null };
    const result = await completePaidSession(tx, { transaction, pkg, routerId: 'r1', location: {} });

    expect(result.hotspotUsername).toBe('677123456');
    expect(result.hotspotPin).toMatch(/^\d{6}$/);
    expect(tx.transaction.updateMany.mock.calls[0][0].where).toEqual({ id: 't1', status: 'PENDING' });
    expect(tx.transaction.updateMany.mock.calls[0][0].data).toMatchObject({
      macBindCount: 1,
      adapterType: 'mikrotik',
      enforcementMode: 'ROUTER',
    });
    expect(tx.owner.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { walletBalance: { increment: 98 } },
    });
    expect(tx.walletLedgerEntry.create.mock.calls[0][0].data.type).toBe('PAYMENT_CREDIT');

    const grant = prisma.routerCommand.create.mock.calls[0][0].data;
    expect(grant.type).toBe('GRANT_ACCESS');
    expect(grant.payload.username).toBe('677123456');
    expect(grant.payload.macAddress).toBe('AA:BB');
    expect(grant.payload.downloadSpeedMbPerSec).toBe(3);
  });

  it('shared package does not bind the mac', async () => {
    const tx = makeTx();
    await completePaidSession(tx, {
      transaction,
      pkg: { type: 'TIME_BASED', durationMinutes: 60, maxSharedDevices: 3 },
      routerId: 'r1',
      location: {},
    });
    expect(tx.transaction.updateMany.mock.calls[0][0].data.macBindCount).toBe(0);
    expect(prisma.routerCommand.create.mock.calls[0][0].data.payload.macAddress).toBeNull();
  });

  it('is idempotent: a second claim returns null and grants nothing', async () => {
    const tx = makeTx();
    tx.transaction.updateMany.mockResolvedValue({ count: 0 });
    const result = await completePaidSession(tx, {
      transaction,
      pkg: { type: 'TIME_BASED', durationMinutes: 60 },
      routerId: 'r1',
      location: {},
    });
    expect(result).toBeNull();
    expect(tx.owner.update).not.toHaveBeenCalled();
    expect(prisma.routerCommand.create).not.toHaveBeenCalled();
  });

  it('rejects an invalid phone before touching the database', async () => {
    const tx = makeTx();
    await expect(
      completePaidSession(tx, {
        transaction: { ...transaction, subscriberPhone: '123' },
        pkg: { type: 'TIME_BASED', durationMinutes: 60 },
        routerId: 'r1',
        location: {},
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(tx.transaction.updateMany).not.toHaveBeenCalled();
  });
});
