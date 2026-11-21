import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
}));

vi.mock('../../src/utils/prisma.js', () => ({
  default: { router: { findMany: mocks.findMany } },
}));

import {
  isRadiusClientIpAllowed,
  _resetAllowlistCacheForTests,
} from '../../src/radius/clientAllowlist.js';

describe('clientAllowlist', () => {
  const saved = process.env.RADIUS_ENFORCE_CLIENT_IP;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetAllowlistCacheForTests();
    mocks.findMany.mockResolvedValue([
      {
        id: 'r1',
        radiusClientIp: '203.0.113.5',
        wireguardTunnelIp: '10.66.0.3',
        mikrotikIp: null,
      },
    ]);
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.RADIUS_ENFORCE_CLIENT_IP;
    else process.env.RADIUS_ENFORCE_CLIENT_IP = saved;
    _resetAllowlistCacheForTests();
  });

  it('allows any source when enforcement is off', async () => {
    process.env.RADIUS_ENFORCE_CLIENT_IP = 'false';
    expect(await isRadiusClientIpAllowed('r1', '1.2.3.4')).toBe(true);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('drops unknown IPs when enforcement is on and the router has a list', async () => {
    process.env.RADIUS_ENFORCE_CLIENT_IP = 'true';
    expect(await isRadiusClientIpAllowed('r1', '203.0.113.5')).toBe(true);
    expect(await isRadiusClientIpAllowed('r1', '198.51.100.1')).toBe(false);
  });

  it('allows all sources for a router with an empty IP list', async () => {
    process.env.RADIUS_ENFORCE_CLIENT_IP = 'true';
    mocks.findMany.mockResolvedValue([
      { id: 'r2', radiusClientIp: null, wireguardTunnelIp: null, mikrotikIp: null },
    ]);
    _resetAllowlistCacheForTests();
    expect(await isRadiusClientIpAllowed('r2', '8.8.8.8')).toBe(true);
  });
});