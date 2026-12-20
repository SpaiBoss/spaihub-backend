import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state, prisma, routerAccessMock } = vi.hoisted(() => {
  const state = { transactions: [] };
  const prisma = {
    transaction: {
      async findFirst({ where, include, orderBy }) {
        void orderBy;
        const row = state.transactions.find((tx) => {
          if (where.routerId && tx.routerId !== where.routerId) return false;
          if (where.status && tx.status !== where.status) return false;
          if (where.subscriberPhone && tx.subscriberPhone !== where.subscriberPhone) return false;
          if (where.hotspotPin && tx.hotspotPin !== where.hotspotPin) return false;
          if (where.amountXaf?.gt != null && !(tx.amountXaf > where.amountXaf.gt)) return false;
          if (where.voucherId === null && tx.voucherId != null) return false;
          return true;
        });
        return row ? { ...row, package: row.package, ...(include?.package ? {} : {}) } : null;
      },
      async findUnique({ where, include }) {
        const row = state.transactions.find((tx) => tx.id === where.id);
        return row ? { ...row, package: row.package } : null;
      },
      async update({ where, data, include }) {
        const row = state.transactions.find((tx) => tx.id === where.id);
        Object.assign(row, data);
        return include ? { ...row, package: row.package } : { ...row };
      },
    },
    async $transaction(fn) {
      return fn(prisma);
    },
  };
  const routerAccessMock = {
    grantAccess: vi.fn(async () => ({})),
    rebindMac: vi.fn(async () => ({})),
    kickUser: vi.fn(async () => ({})),
  };
  return { state, prisma, routerAccessMock };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));
vi.mock('../../src/services/routerAccess.js', () => routerAccessMock);

const {
  performMomoWifiLogin,
  GUEST_WIFI_TIME_ENDED,
  shouldKeepHotspotUserOnLogout,
  settleHotspotMomoLogins,
} = await import('../../src/services/momoWifiLogin.js');

const MINUTE = 60 * 1000;
const DEVICE = '11111111-1111-4111-8111-111111111111';
const router = {
  id: 'router-1',
  location: { maxDevicesPerAccessCode: 4 },
};
const grant = vi.fn(async () => {});

function seedPaid(overrides = {}) {
  const tx = {
    id: 'tx-1',
    routerId: 'router-1',
    status: 'SUCCESS',
    voucherId: null,
    subscriberPhone: '654300267',
    hotspotUsername: '654300267',
    hotspotPin: '599725',
    amountXaf: 1000,
    sessionStart: new Date(Date.now() - 10 * MINUTE),
    sessionEnd: new Date(Date.now() - MINUTE),
    entitlementEndsAt: new Date(Date.now() + 50 * MINUTE),
    deviceId: DEVICE,
    subscriberMac: null,
    package: {
      name: '1 Day',
      type: 'TIME_BASED',
      durationMinutes: 1440,
      maxSharedDevices: 1,
      uploadSpeedMbPerSec: 1,
    },
    ...overrides,
  };
  state.transactions = [tx];
  return tx;
}

describe('MoMo WiFi login resume', () => {
  beforeEach(() => {
    state.transactions = [];
    grant.mockClear();
    Object.values(routerAccessMock).forEach((fn) => fn.mockClear());
  });

  it('restores portal access after logout while paid time remains', async () => {
    seedPaid();
    const result = await performMomoWifiLogin({
      router,
      phone: '654300267',
      pin: '599725',
      deviceId: DEVICE,
      macAddress: null,
      provisionHotspotUser: grant,
    });
    expect(result.ok).toBe(true);
    expect(result.message).toBe('WiFi login restored');
    expect(state.transactions[0].sessionEnd).toEqual(state.transactions[0].entitlementEndsAt);
    expect(grant).toHaveBeenCalled();
    const minutes = grant.mock.calls[0][0].sessionMinutes;
    expect(minutes).toBeGreaterThan(1430 - 11);
    expect(minutes).toBeLessThanOrEqual(1430);
  });

  it('rejects wrong pin', async () => {
    seedPaid();
    const result = await performMomoWifiLogin({
      router,
      phone: '654300267',
      pin: '000000',
      deviceId: DEVICE,
      provisionHotspotUser: grant,
    });
    expect(result).toMatchObject({ ok: false, error: expect.any(String) });
  });

  it('resumes when DB entitlement matched shortened sessionEnd after logout', async () => {
    const sessionStart = new Date(Date.now() - 10 * MINUTE);
    seedPaid({
      sessionStart,
      sessionEnd: new Date(Date.now() - MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
      package: {
        name: '1 Day',
        type: 'TIME_BASED',
        durationMinutes: 1440,
        maxSharedDevices: 1,
        uploadSpeedMbPerSec: 1,
      },
    });
    const result = await performMomoWifiLogin({
      router,
      phone: '654300267',
      pin: '599725',
      deviceId: DEVICE,
      provisionHotspotUser: grant,
    });
    expect(result.ok).toBe(true);
    expect(grant).toHaveBeenCalled();
  });

  it('rejects expired paid time', async () => {
    seedPaid({
      sessionStart: new Date(Date.now() - 1441 * MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
      sessionEnd: new Date(Date.now() - 2 * MINUTE),
      package: {
        name: '1 Day',
        type: 'TIME_BASED',
        durationMinutes: 1440,
        maxSharedDevices: 1,
        uploadSpeedMbPerSec: 1,
      },
    });
    const result = await performMomoWifiLogin({
      router,
      phone: '654300267',
      pin: '599725',
      deviceId: DEVICE,
      provisionHotspotUser: grant,
    });
    expect(result).toMatchObject({ ok: false, error: GUEST_WIFI_TIME_ENDED });
  });

  it('kicks expired MoMo users reported by hotspot-active', async () => {
    seedPaid({
      sessionStart: new Date(Date.now() - 1441 * MINUTE),
      sessionEnd: new Date(Date.now() - MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
    });
    await settleHotspotMomoLogins(
      { id: 'router-1', location: { ownerId: 'o1', id: 'loc-1' } },
      [{ username: '654300267', mac: 'AA:BB:CC:DD:EE:FF' }]
    );
    expect(routerAccessMock.kickUser).toHaveBeenCalled();
  });

  it('syncs cloud session when guest is on Hex with time left after portal logout', async () => {
    seedPaid({
      sessionEnd: new Date(Date.now() - MINUTE),
      entitlementEndsAt: new Date(Date.now() + 50 * MINUTE),
    });
    await settleHotspotMomoLogins(
      { id: 'router-1', location: { ownerId: 'o1', id: 'loc-1' } },
      [{ username: '654300267', mac: 'AA:BB:CC:DD:EE:FF' }]
    );
    expect(state.transactions[0].sessionEnd.getTime()).toBeGreaterThan(Date.now());
    expect(routerAccessMock.kickUser).not.toHaveBeenCalled();
  });

  it('keeps hotspot user on router after MoMo logout while time remains', () => {
    const session = seedPaid();
    expect(shouldKeepHotspotUserOnLogout(session)).toBe(true);
    expect(
      shouldKeepHotspotUserOnLogout({
        ...session,
        sessionStart: new Date(Date.now() - 1441 * MINUTE),
        entitlementEndsAt: new Date(Date.now() - MINUTE),
      })
    ).toBe(false);
  });
});