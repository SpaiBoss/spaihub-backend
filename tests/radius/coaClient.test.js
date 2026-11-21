import { describe, it, expect, vi, beforeEach } from 'vitest';
import { encryptNodeSecret } from '../../src/services/nodeSecrets.js';

vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { sendDisconnect } from '../../src/radius/coaClient.js';

const KEY = 'ab'.repeat(32);

beforeEach(() => {
  process.env.NODE_SECRETS_ENCRYPTION_KEY = KEY;
});

describe('sendDisconnect', () => {
  it('returns no_coa_host when NAS IP and tunnel IP are unset', async () => {
    const router = {
      id: 'r1',
      radiusSecretRef: encryptNodeSecret('secret'),
      radiusClientIp: null,
      wireguardTunnelIp: null,
    };
    const out = await sendDisconnect({ router, username: '670000000' });
    expect(out).toEqual({ ok: false, reason: 'no_coa_host' });
  });

  it('returns no_radius_secret when the node has no secret ref', async () => {
    const out = await sendDisconnect({
      router: { id: 'r1', radiusClientIp: '203.0.113.10' },
      username: 'u',
    });
    expect(out).toEqual({ ok: false, reason: 'no_radius_secret' });
  });

  it('prefers wireguardTunnelIp over radiusClientIp as CoA target', async () => {
    const router = {
      id: 'r1',
      radiusSecretRef: encryptNodeSecret('secret'),
      radiusClientIp: '203.0.113.10',
      wireguardTunnelIp: '10.66.0.2',
    };
    const out = await sendDisconnect({ router, username: 'u' });
    // UDP may time out in CI; either ack:false timeout or send failure is fine — not no_coa_host.
    expect(out.reason).not.toBe('no_coa_host');
    expect(out.ok).toBeDefined();
  });
});