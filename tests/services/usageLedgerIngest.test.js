import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: { findFirst: vi.fn() },
  usageRecord: { create: vi.fn() },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { ingestUsageEvent } from '../../src/services/usageLedger.js';

const router = { id: 'r-opennds', adapterType: 'opennds' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ingestUsageEvent MAC resolution', () => {
  it('resolves username from clientMac when username is omitted', async () => {
    mocks.transaction.findFirst.mockResolvedValue({
      id: 'tx1',
      hotspotUsername: '670000000',
    });
    mocks.usageRecord.create.mockResolvedValue({});

    const status = await ingestUsageEvent(router, {
      eventId: 'mac-e1',
      clientMac: 'AA:BB:CC:DD:EE:FF',
      kind: 'interim',
      inputOctets: 1,
      outputOctets: 2,
      sessionSeconds: 3,
    });

    expect(status).toBe('inserted');
    expect(mocks.usageRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          username: '670000000',
          transactionId: 'tx1',
        }),
      })
    );
  });
});