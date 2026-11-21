import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    routerCommand: { create: vi.fn() },
  },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { OpenNdsAdapter } from '../../src/adapters/opennds/OpenNdsAdapter.js';
import { OPENNDS_CAPABILITIES } from '../../src/adapters/opennds/capabilities.js';
import { adapterRegistry } from '../../src/adapters/defaultRegistry.js';
import { ADAPTER_IDS } from '../../src/adapters/types.js';

const { prisma } = mocks;
const adapter = new OpenNdsAdapter();

beforeEach(() => {
  vi.clearAllMocks();
  prisma.routerCommand.create.mockResolvedValue({ id: 'c1' });
});

describe('OpenNdsAdapter', () => {
  it('is registered and reports opennds capabilities', () => {
    expect(adapterRegistry.isAvailable(ADAPTER_IDS.OPENNDS)).toBe(true);
    expect(adapter.capabilities()).toEqual(OPENNDS_CAPABILITIES);
    expect(adapter.capabilities().antiTether).toBe('none');
    expect(adapter.capabilities().perUserSpeed).toBe('threshold');
  });

  it('queues GRANT_ACCESS with ndsctl-shaped payload', async () => {
    const result = await adapter.authorize(
      { id: 'tx1', nodeId: 'r1', username: '670000000', mac: 'AA:BB:CC:DD:EE:FF', ip: '10.0.0.5' },
      { sessionSeconds: 3600, bytes: null, upKbps: 8000, downKbps: 24000 }
    );
    expect(result.ok).toBe(true);
    expect(prisma.routerCommand.create.mock.calls[0][0].data).toMatchObject({
      routerId: 'r1',
      type: 'GRANT_ACCESS',
      payload: {
        action: 'auth',
        sessionId: 'tx1',
        clientMac: 'AA:BB:CC:DD:EE:FF',
        clientIp: '10.0.0.5',
        sessionSeconds: 3600,
        uploadRateKbps: 8000,
        downloadRateKbps: 24000,
      },
    });
  });

  it('queues KICK_USER deauth and rejects live limit changes', async () => {
    const kick = await adapter.revoke({ id: 'tx1', nodeId: 'r1', username: 'u', mac: 'AA:BB' });
    expect(kick.ok).toBe(true);
    expect(prisma.routerCommand.create.mock.calls[0][0].data.payload.action).toBe('deauth');

    const limits = await adapter.updateLimits({}, {});
    expect(limits).toMatchObject({ ok: false, code: 'unsupported' });
  });

  it('normalizeUsage produces agent-sourced canonical records', () => {
    const record = adapter.normalizeUsage({
      eventId: 'e1',
      nodeId: 'r1',
      username: 'u',
      kind: 'interim',
      inputOctets: 10,
      outputOctets: 20,
      sessionSeconds: 30,
    });
    expect(record.source).toBe('agent');
    expect(record.inputOctets).toBe(10n);
    expect(record.outputOctets).toBe(20n);
  });

  it('provisionNodeConfig is owner-step shaped and never embeds a live secret when none was passed', () => {
    const guide = adapter.provisionNodeConfig({ id: 'r1', name: 'Cafe' });
    expect(guide.helpSlug).toBe('setup-opennds');
    expect(guide.steps?.length).toBeGreaterThanOrEqual(3);
    expect(guide.artifacts.map((a) => a.id)).toEqual(['install', 'fas']);
    expect(guide.artifacts[0].body).toContain('<agent-token-shown-once-at-create>');
    expect(guide.artifacts[0].body).not.toMatch(/sha_/);
  });
});
