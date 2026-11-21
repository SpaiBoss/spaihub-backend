import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    routerCommand: { create: vi.fn() },
    router: {
      findMany: vi.fn(),
      findUnique: vi.fn(async () => ({ adapterType: 'mikrotik' })),
    },
  },
}));
vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { prisma } = mocks;

import * as legacy from '../../src/services/mikrotik.js';
import * as routerAccess from '../../src/services/routerAccess.js';
import { MikrotikAdapter, toLegacyGrantInput } from '../../src/adapters/mikrotik/MikrotikAdapter.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';
import { adapterRegistry, getAdapter } from '../../src/adapters/defaultRegistry.js';
import { AdapterNotImplementedError } from '../../src/adapters/registry.js';
import { validateCapabilitySet } from '../../src/adapters/capabilities.js';
import { commandToRouterOs, buildRouterSetup } from '../../src/services/mikrotikScripts.js';

beforeEach(() => vi.clearAllMocks());

const lastCommand = () => {
  const calls = prisma.routerCommand.create.mock.calls;
  return calls[calls.length - 1][0];
};

describe('MikroTik capabilities', () => {
  it('are valid and describe what SpaiHub really does today', () => {
    expect(validateCapabilitySet(MIKROTIK_CAPABILITIES).ok).toBe(true);
    expect(MIKROTIK_CAPABILITIES).toEqual({
      timeLimit: true,
      idleTimeout: false,
      perUserSpeed: 'hard',
      dataCap: 'router',
      forceDisconnect: true,
      liveLimitChange: false,
      antiTether: 'none',
      interimAccounting: false,
      verification: 'verified-docs',
    });
  });

  it('anti-tether stays off', () => {
    expect(new MikrotikAdapter().capabilities().antiTether).toBe('none');
  });
});

describe('default registry', () => {
  it('mikrotik remains registered (opennds may also be)', () => {
    expect(adapterRegistry.listAvailable()).toContain('mikrotik');
    expect(getAdapter('mikrotik')).toBeInstanceOf(MikrotikAdapter);
  });

  it('nodes without an adapter type use mikrotik', () => {
    expect(getAdapter(undefined)).toBeInstanceOf(MikrotikAdapter);
    expect(getAdapter(null)).toBeInstanceOf(MikrotikAdapter);
    expect(getAdapter('mikrotik').describe().id).toBe('mikrotik');
  });

  it('unifi is not implemented', () => {
    expect(() => getAdapter('unifi')).toThrow(AdapterNotImplementedError);
  });
});

describe('routerAccess produces exactly what the legacy functions produced', () => {
  const inputs = [
    { routerId: 'r1', username: 'u', password: 'p', sessionMinutes: 60 },
    {
      routerId: 'r1',
      username: '677123456',
      password: '123456',
      sessionMinutes: 1440,
      packageType: 'DATA_BASED',
      dataCapMb: 500,
      uploadSpeedMbPerSec: 2,
      downloadSpeedMbPerSec: 3,
      sharedUsers: 2,
      macCookieMinutes: 90,
      macAddress: 'AA:BB',
    },
    {
      routerId: 'r2',
      username: 'v',
      password: 'q',
      sessionMinutes: 45,
      packageType: 'TIME_BASED',
      dataCapMb: 2048,
      uploadSpeedMbPerSec: 1,
      downloadSpeedMbPerSec: null,
      sharedUsers: 5,
      macCookieMinutes: 15,
      macAddress: null,
    },
    { routerId: 'r3', username: 'x', password: 'y', sessionMinutes: 10080, uploadSpeedMbPerSec: 10, downloadSpeedMbPerSec: 100 },
  ];

  it.each(inputs.map((input, i) => [i, input]))('grantAccess case %i', async (_i, input) => {
    await legacy.grantAccess(input);
    const expected = lastCommand();
    prisma.routerCommand.create.mockClear();

    await routerAccess.grantAccess(input);
    expect(prisma.routerCommand.create).toHaveBeenCalledTimes(1);
    expect(lastCommand()).toEqual(expected);
  });

  it.each([
    [{ routerId: 'r1', username: 'u' }],
    [{ routerId: 'r1', username: 'u', macAddress: 'AA:BB' }],
  ])('kickUser %#', async (input) => {
    await legacy.kickUser(input);
    const expected = lastCommand();
    prisma.routerCommand.create.mockClear();
    await routerAccess.kickUser(input);
    expect(lastCommand()).toEqual(expected);
  });

  it('rebindMac and queueAccessPolicyUpdate delegate to the legacy functions', async () => {
    await routerAccess.rebindMac({ routerId: 'r1', username: 'u', macAddress: 'AA' });
    expect(lastCommand().data.type).toBe('REBIND_MAC');
    prisma.router.findMany.mockResolvedValue([{ id: 'r1' }]);
    await routerAccess.queueAccessPolicyUpdate('loc', {});
    expect(lastCommand().data).toEqual({
      routerId: 'r1',
      type: 'UPDATE_ACCESS_POLICY',
      payload: { enableAntiTethering: false },
    });
  });
});

describe('MikrotikAdapter methods', () => {
  const adapter = new MikrotikAdapter();
  const session = { id: 's1', nodeId: 'r1', username: '677123456', password: '123456', mac: 'AA:BB' };
  const limits = {
    sessionSeconds: 3600,
    bytes: 500 * 1024 * 1024,
    upKbps: 16000,
    downKbps: 24000,
    maxDevices: 1,
    packageType: 'DATA_BASED',
  };

  it('describe', () => {
    expect(adapter.describe()).toEqual({
      id: 'mikrotik',
      displayName: 'MikroTik (RouterOS / CHR)',
      vendorProfiles: ['mikrotik'],
      legacyScriptSetup: true,
    });
  });

  it('toLegacyGrantInput converts canonical limits back to legacy units', () => {
    expect(toLegacyGrantInput(session, limits)).toEqual({
      routerId: 'r1',
      username: '677123456',
      password: '123456',
      sessionMinutes: 60,
      packageType: 'DATA_BASED',
      dataCapMb: 500,
      uploadSpeedMbPerSec: 2,
      downloadSpeedMbPerSec: 3,
      sharedUsers: 1,
      macCookieMinutes: null,
      macAddress: 'AA:BB',
    });
  });

  it('authorize queues a GRANT_ACCESS and returns ok', async () => {
    expect(await adapter.authorize(session, limits)).toEqual({ ok: true, queued: true });
    expect(lastCommand().data.type).toBe('GRANT_ACCESS');
  });

  it('authorize reports a failure as a result instead of throwing', async () => {
    prisma.routerCommand.create.mockRejectedValueOnce(new Error('db down'));
    expect(await adapter.authorize(session, limits)).toEqual({ ok: false, code: 'error', reason: 'db down' });
  });

  it('buildAuthReply returns the same RouterOS text the router would import', async () => {
    await adapter.authorize(session, limits);
    const queued = lastCommand().data;
    const reply = adapter.buildAuthReply(session, limits);
    expect(reply.routerScript).toBe(commandToRouterOs({ id: 's1', type: 'GRANT_ACCESS', payload: queued.payload }));
  });

  it('revoke queues KICK_USER', async () => {
    expect(await adapter.revoke(session)).toEqual({ ok: true, queued: true });
    expect(lastCommand().data).toEqual({
      routerId: 'r1',
      type: 'KICK_USER',
      payload: { username: '677123456', macAddress: 'AA:BB' },
    });
  });

  it('updateLimits is unsupported because liveLimitChange is false', async () => {
    const result = await adapter.updateLimits(session, limits);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('unsupported');
    expect(MIKROTIK_CAPABILITIES.liveLimitChange).toBe(false);
  });

  it('normalizeUsage turns a presence report into a snapshot record with no byte counters', () => {
    const at = new Date('2026-01-01T00:00:00Z');
    expect(adapter.normalizeUsage({ nodeId: 'r1', username: 'u', mac: 'AA', at })).toEqual({
      eventId: `r1:u:${at.getTime()}`,
      nodeId: 'r1',
      sessionId: null,
      username: 'u',
      kind: 'snapshot',
      inputOctets: 0n,
      outputOctets: 0n,
      sessionSeconds: 0,
      recordedAt: at,
      source: 'router-api',
    });
  });

  it('provisionNodeConfig reuses the existing setup generators', () => {
    const node = { routerToken: 'tok', deploymentType: 'PHYSICAL' };
    const out = adapter.provisionNodeConfig(node);
    const setup = buildRouterSetup('tok', {}, { deploymentType: 'PHYSICAL' });
    expect(out.scriptOrder).toEqual(setup.scriptOrder);
    expect(out.artifacts.map((a) => a.id)).toEqual(['hotspot', 'connection']);
    expect(out.artifacts[0].body).toBe(setup.hotspotSetupScript);
    expect(out.artifacts[1].body).toBe(setup.connectionScript);
  });

  it('provisionNodeConfig for a CHR starts with the bootstrap script', () => {
    const out = adapter.provisionNodeConfig({ routerToken: 'tok', deploymentType: 'CHR' });
    expect(out.artifacts.map((a) => a.id)).toEqual(['chrBootstrap', 'hotspot', 'connection']);
  });

  it('provisionNodeConfig surfaces validation errors', () => {
    const out = adapter.provisionNodeConfig({ routerToken: 'tok', lanInterface: 'bad name!' });
    expect(out.error).toBe('Invalid LAN interface name');
    expect(out.artifacts).toEqual([]);
  });
});
