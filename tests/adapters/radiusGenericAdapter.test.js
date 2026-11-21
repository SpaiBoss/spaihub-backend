import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendDisconnect: vi.fn(),
  router: { findUnique: vi.fn() },
  transaction: { findUnique: vi.fn() },
}));

vi.mock('../../src/radius/coaClient.js', () => ({ sendDisconnect: mocks.sendDisconnect }));
vi.mock('../../src/utils/prisma.js', () => ({
  default: { router: mocks.router, transaction: mocks.transaction },
}));
vi.mock('../../src/utils/logger.js', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { RadiusGenericAdapter } from '../../src/adapters/radius-generic/RadiusGenericAdapter.js';

describe('RadiusGenericAdapter', () => {
  const adapter = new RadiusGenericAdapter();
  const saved = {};

  beforeEach(() => {
    for (const key of ['API_BASE_URL', 'FRONTEND_URL', 'RADIUS_PUBLIC_HOST']) {
      saved[key] = process.env[key];
    }
    process.env.API_BASE_URL = 'https://api.example.com';
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.RADIUS_PUBLIC_HOST = 'radius.example.com';
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('describes radius-generic with vendor profiles', () => {
    expect(adapter.describe()).toMatchObject({
      id: 'radius-generic',
      vendorProfiles: expect.arrayContaining(['pfsense', 'opnsense', 'omada', 'radius-generic-basic']),
    });
  });

  it('authorize is local (no command queue); revoke sends CoA when configured', async () => {
    const auth = await adapter.authorize({}, {});
    expect(auth.ok).toBe(true);
    expect(auth.via).toBe('radius-access-request');

    mocks.router.findUnique.mockResolvedValue({
      id: 'r1',
      radiusClientIp: '203.0.113.1',
    });
    mocks.transaction.findUnique.mockResolvedValue({
      routerSessionId: 'S1',
      hotspotUsername: '670000000',
      subscriberMac: null,
    });
    mocks.sendDisconnect.mockResolvedValue({ ok: true, ack: true });

    const rev = await adapter.revoke({ nodeId: 'r1', id: 'tx1', username: '670000000' });
    expect(rev.ok).toBe(true);
    expect(rev.coaAck).toBe(true);
    expect(mocks.sendDisconnect).toHaveBeenCalled();
  });

  it('provisionNodeConfig for Omada is owner-step shaped with per-field copy values', () => {
    const guide = adapter.provisionNodeConfig({
      id: 'router-omada-1',
      routerToken: 'tok-abc',
      vendorProfile: 'omada',
    });
    expect(guide.helpSlug).toBe('setup-radius');
    expect(guide.steps?.length).toBeGreaterThanOrEqual(3);
    expect(guide.artifacts.map((a) => a.id)).toEqual(['radius', 'vendor']);
    const blob = JSON.stringify(guide);
    expect(blob).toContain('radius.example.com:1812');
    expect(blob).toContain('router-omada-1');
    expect(blob).toContain('/api/portal/radius/browserauth');
    expect(blob).toContain('https://app.example.com/portal/tok-abc');
    expect(blob).toContain('<radius-secret-shown-once-at-create>');
  });

  it('provisionNodeConfig for pfSense names Captive Portal steps', () => {
    const guide = adapter.provisionNodeConfig({
      id: 'r-pf',
      routerToken: 'tok',
      vendorProfile: 'pfsense',
      secrets: { radiusSecret: 'once-only-secret' },
    });
    expect(guide.artifacts.find((a) => a.id === 'vendor').body).toMatch(/pfSense/i);
    expect(guide.steps.some((s) => /pfSense/i.test(s.title + s.body))).toBe(true);
    expect(JSON.stringify(guide)).toContain('once-only-secret');
  });

  it('normalizeUsage tags radius-acct', () => {
    const row = adapter.normalizeUsage({
      eventId: 'e1',
      nodeId: 'n1',
      username: '670000000',
      inputOctets: 10,
      outputOctets: 20,
      sessionSeconds: 5,
    });
    expect(row.source).toBe('radius-acct');
    expect(row.inputOctets).toBe(10n);
  });
});
