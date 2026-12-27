import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state, prisma } = vi.hoisted(() => {
  const state = { txs: new Map() };
  const prisma = {
    transaction: {
      async findFirst({ where }) {
        for (const tx of state.txs.values()) {
          if (tx.routerId !== where.routerId) continue;
          if (tx.hotspotUsername !== where.hotspotUsername) continue;
          if (tx.status !== where.status) continue;
          if (where.sessionEnd?.gt && tx.sessionEnd <= where.sessionEnd.gt) continue;
          return { ...tx };
        }
        return null;
      },
      async update({ where, data }) {
        const tx = state.txs.get(where.id);
        if (!tx) throw new Error('missing');
        Object.assign(tx, data);
        return { ...tx };
      },
    },
  };
  return { state, prisma };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));

const { ingestHotspotActiveUsage } = await import('../../src/services/hotspotUsageIngest.js');

describe('ingestHotspotActiveUsage', () => {
  beforeEach(() => {
    state.txs.clear();
    state.txs.set('t1', {
      id: 't1',
      routerId: 'r1',
      hotspotUsername: 'user1',
      status: 'SUCCESS',
      sessionEnd: new Date(Date.now() + 3600000),
      usageBytesSeen: null,
    });
  });

  it('stores session byte total', async () => {
    await ingestHotspotActiveUsage('r1', [
      { username: 'user1', mac: 'x', bytesIn: 100, bytesOut: 50 },
    ]);
    expect(state.txs.get('t1').usageBytesSeen).toBe(150n);
  });

  it('accumulates when counters reset', async () => {
    state.txs.get('t1').usageBytesSeen = 500n;
    await ingestHotspotActiveUsage('r1', [
      { username: 'user1', mac: 'x', bytesIn: 40, bytesOut: 10 },
    ]);
    expect(state.txs.get('t1').usageBytesSeen).toBe(550n);
  });
});