import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    router: { findUnique: vi.fn() },
  },
  revoke: vi.fn(),
  authorize: vi.fn(),
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/adapters/defaultRegistry.js', () => ({
  getAdapter: () => ({
    authorize: mocks.authorize,
    revoke: mocks.revoke,
  }),
}));
vi.mock('../../src/services/mikrotik.js', () => ({
  rebindMac: vi.fn(),
  queueAccessPolicyUpdate: vi.fn(),
}));

import { kickUser } from '../../src/services/routerAccess.js';

describe('routerAccess.kickUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.router.findUnique.mockResolvedValue({ adapterType: 'radius-generic' });
  });

  it('does not throw when the adapter cannot force-disconnect', async () => {
    mocks.revoke.mockResolvedValue({
      ok: false,
      code: 'unsupported',
      reason: 'forceDisconnect is not supported by this adapter',
    });
    const result = await kickUser({ routerId: 'r1', username: '670000000' });
    expect(result).toMatchObject({ skipped: true, code: 'unsupported' });
  });

  it('returns CoA result when revoke succeeds without a live NAS ack', async () => {
    mocks.revoke.mockResolvedValue({
      ok: true,
      via: 'radius-coa',
      coaAck: false,
      reason: 'no_coa_host',
    });
    const result = await kickUser({ routerId: 'r1', username: '670000000' });
    expect(result).toMatchObject({ ok: true, coaAck: false });
  });

  it('still throws on hard adapter failures', async () => {
    mocks.revoke.mockResolvedValue({ ok: false, code: 'error', reason: 'boom' });
    await expect(kickUser({ routerId: 'r1', username: '670000000' })).rejects.toThrow(/boom/);
  });
});
