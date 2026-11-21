import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    transaction: { findFirst: vi.fn() },
  },
  endHotspotSession: vi.fn(),
  buildKickDisconnectMeta: vi.fn(),
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/services/sessionLifecycle.js', () => ({
  endHotspotSession: mocks.endHotspotSession,
}));
vi.mock('../../src/services/kickDisconnectMeta.js', () => ({
  buildKickDisconnectMeta: mocks.buildKickDisconnectMeta,
}));

import { kickSession } from '../../src/controllers/sessionController.js';

function res() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => {
    r.statusCode = c;
    return r;
  };
  r.json = (b) => {
    r.body = b;
    return r;
  };
  return r;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('kickSession', () => {
  it('returns disconnect metadata with session ended message', async () => {
    const tx = {
      id: 'tx1',
      ownerId: 'o1',
      status: 'SUCCESS',
      sessionEnd: new Date(Date.now() + 60_000),
      router: { id: 'r1', adapterType: 'radius-generic', vendorProfile: 'pfsense' },
    };
    mocks.prisma.transaction.findFirst.mockResolvedValue(tx);
    mocks.endHotspotSession.mockResolvedValue({
      ended: true,
      kickResult: { ok: true, via: 'radius-coa', coaAck: false },
    });
    mocks.buildKickDisconnectMeta.mockResolvedValue({
      adapterType: 'radius-generic',
      skipped: false,
      via: 'radius-coa',
      coaAck: false,
      approximate: true,
    });

    const r = res();
    await kickSession({ params: { transactionId: 'tx1' }, owner: { id: 'o1' } }, r, vi.fn());

    expect(r.body).toEqual({
      message: 'Session ended',
      disconnect: {
        adapterType: 'radius-generic',
        skipped: false,
        via: 'radius-coa',
        coaAck: false,
        approximate: true,
      },
    });
    expect(mocks.endHotspotSession).toHaveBeenCalledWith(tx);
  });

  it('404 when no active session', async () => {
    mocks.prisma.transaction.findFirst.mockResolvedValue(null);
    const r = res();
    await kickSession({ params: { transactionId: 'x' }, owner: { id: 'o1' } }, r, vi.fn());
    expect(r.statusCode).toBe(404);
  });
});