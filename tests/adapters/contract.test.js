/**
 * Shared adapter contract suite. Every registered adapter must satisfy these rules.
 * New adapters are added to the registry and automatically covered.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    routerCommand: { create: vi.fn() },
    router: { findUnique: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { adapterRegistry } from '../../src/adapters/defaultRegistry.js';
import { validateCapabilitySet } from '../../src/adapters/capabilities.js';
import { ANTI_TETHER } from '../../src/adapters/capabilities.js';

const { prisma } = mocks;

beforeEach(() => {
  vi.clearAllMocks();
  prisma.routerCommand.create.mockResolvedValue({ id: 'c1' });
});

const session = {
  id: 'tx-contract',
  nodeId: 'node-1',
  username: '670000000',
  password: '123456',
  mac: 'AA:BB:CC:DD:EE:FF',
  ip: '10.0.0.9',
};

const limits = {
  sessionSeconds: 3600,
  bytes: 100 * 1024 * 1024,
  upKbps: 8000,
  downKbps: 24000,
  maxDevices: 1,
  packageType: 'TIME_BASED',
};

describe.each(adapterRegistry.listAvailable())('adapter contract: %s', (adapterType) => {
  const adapter = adapterRegistry.get(adapterType);

  it('describe() names itself and lists vendor profiles', () => {
    const d = adapter.describe();
    expect(d.id).toBe(adapterType);
    expect(d.displayName).toBeTruthy();
    expect(Array.isArray(d.vendorProfiles)).toBe(true);
    expect(d.vendorProfiles.length).toBeGreaterThan(0);
  });

  it('capabilities() is a valid set and keeps anti-tether off', () => {
    const caps = adapter.capabilities();
    expect(validateCapabilitySet(caps).ok).toBe(true);
    expect(caps.antiTether).toBe(ANTI_TETHER.NONE);
  });

  it('buildAuthReply returns a structured reply', () => {
    const reply = adapter.buildAuthReply(session, limits);
    expect(reply).toBeTruthy();
    const hasShape = Boolean(reply.routerScript || reply.attributes || reply.params);
    expect(hasShape).toBe(true);
  });

  it('authorize and revoke return AdapterResult shapes', async () => {
    const auth = await adapter.authorize(session, limits);
    expect(auth).toHaveProperty('ok');
    if (!auth.ok) expect(['unsupported', 'error']).toContain(auth.code);

    const rev = await adapter.revoke(session);
    expect(rev).toHaveProperty('ok');
    if (!rev.ok) expect(['unsupported', 'error']).toContain(rev.code);
  });

  it('updateLimits is unsupported or ok (never throws)', async () => {
    const result = await adapter.updateLimits(session, limits);
    expect(result).toHaveProperty('ok');
  });

  it('normalizeUsage produces a canonical record with a source', () => {
    const record = adapter.normalizeUsage({
      eventId: `evt-${adapterType}`,
      nodeId: 'node-1',
      username: '670000000',
      kind: 'interim',
      inputOctets: 1,
      outputOctets: 2,
      sessionSeconds: 3,
    });
    expect(record.eventId).toBeTruthy();
    expect(record.nodeId).toBe('node-1');
    expect(['radius-acct', 'agent', 'router-api']).toContain(record.source);
  });

  it('provisionNodeConfig returns artifacts without embedding live secrets', () => {
    const guide = adapter.provisionNodeConfig({
      id: 'node-1',
      routerToken: 'tok',
      deploymentType: 'PHYSICAL',
      location: { name: 'Cafe' },
    });
    expect(Array.isArray(guide.artifacts)).toBe(true);
    const blob = JSON.stringify(guide);
    expect(blob).not.toMatch(/sha_[A-Za-z0-9_-]{20,}/);
  });
});
