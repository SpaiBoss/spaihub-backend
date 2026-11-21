import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    usageRecord: { findMany: vi.fn() },
    transaction: { findFirst: vi.fn(), findMany: vi.fn() },
    router: { findUnique: vi.fn() },
  },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  enforcementModeForCapabilities,
  getEntitlement,
  sessionTimeoutForEntitlement,
  FALLBACK_SLICE_SECONDS,
  authorizeReauth,
} from '../../src/services/entitlementService.js';
import { estimateOvershoot } from '../../src/services/usageLedger.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';
import { BUILT_IN_PROFILES } from '../../src/adapters/profiles/definitions.js';

const { prisma } = mocks;

beforeEach(() => {
  vi.clearAllMocks();
  prisma.usageRecord.findMany.mockResolvedValue([]);
});

describe('enforcementModeForCapabilities', () => {
  it('maps router / accounting-fallback / none', () => {
    expect(enforcementModeForCapabilities(MIKROTIK_CAPABILITIES)).toBe('ROUTER');
    expect(enforcementModeForCapabilities(BUILT_IN_PROFILES.pfsense.capabilities)).toBe('ACCOUNTING_FALLBACK');
    expect(enforcementModeForCapabilities(BUILT_IN_PROFILES.omada.capabilities)).toBe('NONE');
  });
});

describe('getEntitlement + session timeout', () => {
  const future = new Date(Date.now() + 30 * 60 * 1000);

  it('allows a MikroTik-style session with full remaining time', async () => {
    const entitlement = await getEntitlement(
      {
        id: 'tx1',
        status: 'SUCCESS',
        sessionEnd: future,
        package: { dataCapMb: null },
        enforcementMode: 'ROUTER',
      },
      { capabilities: MIKROTIK_CAPABILITIES }
    );
    expect(entitlement.allowed).toBe(true);
    expect(entitlement.remainingSeconds).toBeGreaterThan(29 * 60);
    expect(sessionTimeoutForEntitlement(entitlement)).toBe(entitlement.remainingSeconds);
  });

  it('uses a short slice for accounting-fallback', async () => {
    const entitlement = await getEntitlement(
      {
        id: 'tx1',
        status: 'SUCCESS',
        sessionEnd: future,
        package: { dataCapMb: 1024 },
        enforcementMode: 'ACCOUNTING_FALLBACK',
      },
      { capabilities: BUILT_IN_PROFILES.pfsense.capabilities }
    );
    expect(entitlement.approximate).toBe(true);
    expect(sessionTimeoutForEntitlement(entitlement)).toBe(FALLBACK_SLICE_SECONDS);
  });

  it('refuses when data is exhausted and reports overshoot', async () => {
    const cap = 1024n * 1024n; // 1 MB
    prisma.usageRecord.findMany.mockResolvedValue([
      {
        kind: 'interim',
        inputOctets: 0n,
        outputOctets: cap + 50n,
        sessionSeconds: 60,
        recordedAt: new Date(),
      },
    ]);
    const entitlement = await getEntitlement(
      {
        id: 'tx1',
        status: 'SUCCESS',
        sessionEnd: future,
        package: { dataCapMb: 1 },
        enforcementMode: 'ACCOUNTING_FALLBACK',
      },
      { capabilities: BUILT_IN_PROFILES.pfsense.capabilities }
    );
    expect(entitlement.allowed).toBe(false);
    expect(entitlement.reason).toBe('DATA_EXHAUSTED');
    expect(entitlement.overshootBytes).toBe(50n);
    expect(sessionTimeoutForEntitlement(entitlement)).toBe(0);
  });

  it('refuses when time is expired', async () => {
    const entitlement = await getEntitlement(
      {
        id: 'tx1',
        status: 'SUCCESS',
        sessionEnd: new Date(Date.now() - 1000),
        package: { dataCapMb: null },
      },
      { capabilities: MIKROTIK_CAPABILITIES }
    );
    expect(entitlement.allowed).toBe(false);
    expect(entitlement.reason).toBe('TIME_EXPIRED');
  });
});

describe('estimateOvershoot', () => {
  it('is zero within cap and positive past it', () => {
    expect(estimateOvershoot(100n, 200n)).toBe(0n);
    expect(estimateOvershoot(250n, 200n)).toBe(50n);
    expect(estimateOvershoot(100n, null)).toBe(0n);
  });
});

describe('authorizeReauth', () => {
  it('finds the active session and returns a timeout', async () => {
    const future = new Date(Date.now() + 10 * 60 * 1000);
    prisma.transaction.findFirst.mockResolvedValue({
      id: 'tx1',
      status: 'SUCCESS',
      sessionEnd: future,
      package: { dataCapMb: null },
      enforcementMode: 'ACCOUNTING_FALLBACK',
    });
    prisma.router.findUnique.mockResolvedValue({
      id: 'r1',
      capabilities: BUILT_IN_PROFILES.pfsense.capabilities,
      adapterType: 'radius-generic',
    });
    prisma.usageRecord.findMany.mockResolvedValue([]);

    const result = await authorizeReauth({ routerId: 'r1', username: '670000000' });
    expect(result.allowed).toBe(true);
    expect(result.sessionTimeout).toBeLessThanOrEqual(FALLBACK_SLICE_SECONDS);
  });

  it('returns NO_SESSION when nothing is active', async () => {
    prisma.transaction.findFirst.mockResolvedValue(null);
    const result = await authorizeReauth({ routerId: 'r1', username: 'x' });
    expect(result).toMatchObject({ allowed: false, reason: 'NO_SESSION' });
  });
});
