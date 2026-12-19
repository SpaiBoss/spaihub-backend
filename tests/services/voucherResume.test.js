import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state, prisma, routerAccessMock } = vi.hoisted(() => {
  const state = {
    owner: null,
    vouchers: [],
    transactions: [],
    ledger: [],
  };

  function matches(row, where) {
    if (!where) return true;
    return Object.entries(where).every(([key, expected]) => {
      const value = row[key];
      if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
        if ('gt' in expected && !(value && new Date(value) > new Date(expected.gt))) return false;
        if ('lte' in expected && !(value && new Date(value) <= new Date(expected.lte))) return false;
        if ('not' in expected && value === expected.not) return false;
        return true;
      }
      return value === expected;
    });
  }

  function pick(row, select) {
    if (!select) return { ...row };
    return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
  }

  function withPackage(row, include) {
    return include?.package ? { ...row, package: { ...row.package } } : { ...row };
  }

  const prisma = {
    owner: {
      async findUnique() {
        return state.owner ? { ...state.owner } : null;
      },
      async update({ data }) {
        if (data.walletBalance?.decrement) state.owner.walletBalance -= data.walletBalance.decrement;
        return { ...state.owner };
      },
    },
    contributorAccrual: {
      async aggregate() {
        return { _sum: { amountXaf: 0 } };
      },
    },
    walletLedgerEntry: {
      async create({ data }) {
        state.ledger.push({ ...data });
        return data;
      },
    },
    voucher: {
      async findUnique({ where, include }) {
        const row = state.vouchers.find((v) => v.id === where.id || v.code === where.code);
        return row ? withPackage(row, include) : null;
      },
      async findFirst({ where, include }) {
        const row = state.vouchers.find(
          (v) => v.code === where.code && (!where.locationId || v.locationId === where.locationId)
        );
        return row ? withPackage(row, include) : null;
      },
      async findMany({ where, select }) {
        return state.vouchers.filter((v) => matches(v, where)).map((v) => pick(v, select));
      },
      async update({ where, data }) {
        const row = state.vouchers.find((v) => v.id === where.id);
        Object.assign(row, data);
        return { ...row };
      },
    },
    transaction: {
      async findMany({ where, select }) {
        return state.transactions.filter((row) => matches(row, where)).map((row) => pick(row, select));
      },
      async findFirst({ where, select }) {
        const row = state.transactions.find((r) => matches(r, where));
        return row ? pick(row, select) : null;
      },
      async create({ data }) {
        const row = { id: `tx-${state.transactions.length + 1}`, kickedAt: null, ...data };
        state.transactions.push(row);
        return row;
      },
      async update({ where, data }) {
        const row = state.transactions.find((r) => r.id === where.id);
        Object.assign(row, data);
        return { ...row };
      },
      async updateMany({ where, data }) {
        const rows = state.transactions.filter((r) => matches(r, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
    },
    router: {
      async findFirst() {
        return {
          id: 'router-1',
          isActive: true,
          locationId: 'loc-1',
          location: {
            id: 'loc-1',
            ownerId: 'owner-1',
            isActive: true,
            owner: { status: 'ACTIVE' },
            maxDevicesPerAccessCode: 4,
          },
        };
      },
      async updateMany() {
        return { count: 0 };
      },
      async findMany() {
        return [];
      },
    },
    async $transaction(fn) {
      return fn(prisma);
    },
  };

  const routerAccessMock = {
    kickUser: vi.fn(async () => ({ ok: true })),
    grantAccess: vi.fn(async () => ({ ok: true })),
    rebindMac: vi.fn(async () => ({ ok: true })),
  };

  return { state, prisma, routerAccessMock };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));
vi.mock('../../src/services/routerAccess.js', () => routerAccessMock);
vi.mock('../../src/services/routerCommandService.js', () => ({
  retryStaleDispatchedCommands: vi.fn(async () => {}),
}));
vi.mock('../../src/services/ownerNotify.js', () => ({
  notifyRouterOffline: vi.fn(async () => {}),
}));

const { recordVoucherUse, settleHotspotVoucherLogins, GUEST_VOUCHER_TIME_ENDED } = await import(
  '../../src/services/voucherFee.js'
);
const { redeemVoucher } = await import('../../src/controllers/portalController.js');
const { endHotspotSession } = await import('../../src/services/sessionLifecycle.js');
const { runRouterHealthJob } = await import('../../src/services/routerHealth.js');
const { commandToRouterOs } = await import('../../src/services/mikrotikScripts.js');

const MINUTE = 60 * 1000;
const DEVICE_A = '11111111-1111-4111-8111-111111111111';
const DEVICE_B = '22222222-2222-4222-8222-222222222222';
const MAC_A = 'AA:BB:CC:DD:EE:01';
const MAC_B = 'AA:BB:CC:DD:EE:02';
const router = { id: 'router-1', locationId: 'loc-1', location: { ownerId: 'owner-1' } };

function resMock() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function seedVoucher({ type = 'TIME_BASED', maxSharedDevices = 4, ...overrides } = {}) {
  const voucher = {
    id: 'voucher-1',
    code: 'SPAI-ABCD-EFGH',
    pin: '123456',
    locationId: 'loc-1',
    packageId: 'pkg-1',
    status: 'UNUSED',
    faceValueXaf: 1000,
    expiresAt: null,
    redeemedAt: null,
    redeemedMac: null,
    entitlementEndsAt: null,
    routerReleasedAt: null,
    routerId: null,
    package: {
      id: 'pkg-1',
      name: 'Hour',
      type,
      priceXaf: 1000,
      durationMinutes: 60,
      dataCapMb: type === 'DATA_BASED' ? 1024 : null,
      maxSharedDevices,
      uploadSpeedMbPerSec: 1,
    },
    ...overrides,
  };
  state.vouchers.push(voucher);
  return voucher;
}

async function redeem({ deviceId = DEVICE_A, macAddress = MAC_A } = {}) {
  const res = resMock();
  const next = vi.fn();
  await redeemVoucher(
    { params: { routerToken: 'token-1' }, body: { code: 'SPAI-ABCD-EFGH', pin: '123456', deviceId, macAddress } },
    res,
    next
  );
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

function logOutEveryone() {
  const now = new Date();
  for (const row of state.transactions) row.sessionEnd = now;
}

describe('voucher resume after logout', () => {
  beforeEach(() => {
    state.owner = { id: 'owner-1', status: 'ACTIVE', walletBalance: 5000, vouchersEnabled: true };
    state.vouchers = [];
    state.transactions = [];
    state.ledger = [];
    Object.values(routerAccessMock).forEach((fn) => fn.mockClear());
  });

  it('starts the ticket clock at first use', async () => {
    seedVoucher();
    const before = Date.now();
    const res = await redeem();
    expect(res.statusCode).toBe(200);
    const voucher = state.vouchers[0];
    expect(voucher.status).toBe('REDEEMED');
    const ends = new Date(voucher.entitlementEndsAt).getTime();
    expect(ends).toBeGreaterThanOrEqual(before + 60 * MINUTE);
    expect(ends).toBeLessThanOrEqual(Date.now() + 60 * MINUTE);
  });

  it('lets the guest log back in with the time left and no second fee', async () => {
    seedVoucher();
    await redeem();
    const endsAt = state.vouchers[0].entitlementEndsAt;
    logOutEveryone();
    routerAccessMock.grantAccess.mockClear();

    const res = await redeem();
    expect(res.statusCode).toBe(200);
    expect(res.body.message).toBe('Voucher resumed');
    expect(state.transactions).toHaveLength(2);
    expect(state.transactions[1]).toMatchObject({ amountXaf: 0, platformFeeXaf: 0, sessionEnd: endsAt });
    expect(state.owner.walletBalance).toBe(4900);
    expect(state.ledger).toHaveLength(1);
    const grant = routerAccessMock.grantAccess.mock.calls[0][0];
    expect(grant.sessionMinutes).toBeGreaterThan(0);
    expect(grant.sessionMinutes).toBeLessThanOrEqual(60);
  });

  it('resumes while vouchers are suspended, but refuses a new extra device', async () => {
    seedVoucher();
    await redeem();
    state.owner.vouchersEnabled = false;

    const extra = await redeem({ deviceId: DEVICE_B, macAddress: MAC_B });
    expect(extra.statusCode).toBe(403);
    expect(extra.body.error).toBe('voucherAskStaff');

    logOutEveryone();
    const resumed = await redeem();
    expect(resumed.statusCode).toBe(200);
    expect(resumed.body.message).toBe('Voucher resumed');
  });

  it('gives an extra device the same end time, not a fresh duration', async () => {
    seedVoucher();
    await redeem();
    state.vouchers[0].entitlementEndsAt = new Date(Date.now() + 20 * MINUTE);
    routerAccessMock.grantAccess.mockClear();

    const extra = await redeem({ deviceId: DEVICE_B, macAddress: MAC_B });
    expect(extra.statusCode).toBe(200);
    expect(state.transactions[1].sessionEnd).toEqual(state.vouchers[0].entitlementEndsAt);
    expect(routerAccessMock.grantAccess.mock.calls[0][0].sessionMinutes).toBe(20);
  });

  it('refuses the code once the ticket time has ended', async () => {
    seedVoucher({
      status: 'REDEEMED',
      redeemedAt: new Date(Date.now() - 90 * MINUTE),
      entitlementEndsAt: new Date(Date.now() - 30 * MINUTE),
    });
    const res = await redeem();
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe(GUEST_VOUCHER_TIME_ENDED);
    expect(state.transactions).toHaveLength(0);
  });

  it('falls back to first use plus duration for tickets redeemed before the clock existed', async () => {
    const voucher = seedVoucher({ status: 'REDEEMED', redeemedAt: new Date(Date.now() - 10 * MINUTE) });
    const result = await recordVoucherUse(prisma, {
      voucher,
      ownerId: 'owner-1',
      locationId: 'loc-1',
      routerId: 'router-1',
      deviceId: DEVICE_A,
      hotspotUsername: voucher.code,
      hotspotPin: voucher.pin,
      sessionStart: new Date(),
      sessionEnd: new Date(Date.now() + 60 * MINUTE),
      resume: true,
    });
    expect(result).toMatchObject({ ok: true, charged: false, firstUse: false });
    const minutesLeft = (result.sessionEnd.getTime() - Date.now()) / MINUTE;
    expect(minutesLeft).toBeGreaterThan(49);
    expect(minutesLeft).toBeLessThanOrEqual(50);
  });

  it('does not re-grant a data ticket on resume, and rebinds a single-device ticket to the new MAC', async () => {
    seedVoucher({ type: 'DATA_BASED', maxSharedDevices: 1 });
    await redeem();
    expect(routerAccessMock.grantAccess).toHaveBeenCalledTimes(1);
    logOutEveryone();

    const res = await redeem({ deviceId: DEVICE_B, macAddress: MAC_B });
    expect(res.statusCode).toBe(200);
    expect(routerAccessMock.grantAccess).toHaveBeenCalledTimes(1);
    expect(routerAccessMock.rebindMac).toHaveBeenCalledWith({
      routerId: 'router-1',
      username: 'SPAI-ABCD-EFGH',
      macAddress: MAC_B,
    });
  });

  it('keeps the hotspot user on voucher logout', async () => {
    const session = {
      id: 'tx-9',
      voucherId: 'voucher-1',
      routerId: 'router-1',
      hotspotUsername: 'SPAI-ABCD-EFGH',
      subscriberMac: MAC_A,
      sessionEnd: new Date(Date.now() + 30 * MINUTE),
      kickedAt: null,
    };
    state.transactions.push(session);
    await endHotspotSession(session, { keepUser: true });
    expect(routerAccessMock.kickUser).toHaveBeenCalledWith(expect.objectContaining({ keepUser: true }));
    expect(state.transactions[0].sessionEnd <= new Date()).toBe(true);

    routerAccessMock.kickUser.mockClear();
    state.transactions.push({
      id: 'tx-momo-ended',
      routerId: 'router-1',
      hotspotUsername: '677000000',
      subscriberMac: MAC_A,
      sessionEnd: new Date(Date.now() + MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
      amountXaf: 1000,
      kickedAt: null,
    });
    await endHotspotSession({
      id: 'tx-momo-ended',
      routerId: 'router-1',
      hotspotUsername: '677000000',
      subscriberMac: MAC_A,
      sessionEnd: new Date(Date.now() + MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
      amountXaf: 1000,
    });
    expect(routerAccessMock.kickUser.mock.calls[0][0]).not.toHaveProperty('keepUser');
  });

  it('writes a keep-user kick that leaves the hotspot user in place', () => {
    const byMac = commandToRouterOs({
      id: 'k1',
      type: 'KICK_USER',
      payload: { username: 'SPAI-ABCD-EFGH', macAddress: MAC_A, keepUser: true },
    });
    expect(byMac).toContain(`/ip hotspot active remove [find mac-address="${MAC_A}"]`);
    expect(byMac).toContain(`/ip hotspot cookie remove [find mac-address="${MAC_A}"]`);
    expect(byMac).not.toContain('/ip hotspot user remove');

    const byUser = commandToRouterOs({
      id: 'k2',
      type: 'KICK_USER',
      payload: { username: 'SPAI-ABCD-EFGH', keepUser: true },
    });
    expect(byUser).toContain('/ip hotspot active remove [find user=$username]');
    expect(byUser).not.toContain('/ip hotspot user remove');
  });

  it('records a zero-fee row when a used ticket logs back in on the router', async () => {
    seedVoucher({
      status: 'REDEEMED',
      redeemedAt: new Date(Date.now() - 10 * MINUTE),
      entitlementEndsAt: new Date(Date.now() + 50 * MINUTE),
    });
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ABCD-EFGH', mac: MAC_A }]);
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ABCD-EFGH', mac: MAC_A }]);
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0]).toMatchObject({
      amountXaf: 0,
      platformFeeXaf: 0,
      deviceId: `router:${MAC_A}`,
      sessionEnd: state.vouchers[0].entitlementEndsAt,
    });
    expect(routerAccessMock.kickUser).not.toHaveBeenCalled();
  });

  it('disconnects a used ticket seen on the router after its time ended', async () => {
    seedVoucher({
      status: 'REDEEMED',
      redeemedAt: new Date(Date.now() - 90 * MINUTE),
      entitlementEndsAt: new Date(Date.now() - 30 * MINUTE),
    });
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ABCD-EFGH', mac: MAC_A }]);
    expect(state.transactions).toHaveLength(0);
    expect(routerAccessMock.kickUser).toHaveBeenCalledWith({
      routerId: 'router-1',
      username: 'SPAI-ABCD-EFGH',
      macAddress: null,
    });
    expect(state.vouchers[0].routerReleasedAt).toBeInstanceOf(Date);
  });

  it('removes the hotspot user once when the ticket ends', async () => {
    seedVoucher({
      status: 'REDEEMED',
      routerId: 'router-1',
      redeemedAt: new Date(Date.now() - 90 * MINUTE),
      entitlementEndsAt: new Date(Date.now() - MINUTE),
    });
    seedVoucher({
      id: 'voucher-2',
      code: 'SPAI-LIVE-0001',
      status: 'REDEEMED',
      routerId: 'router-1',
      redeemedAt: new Date(),
      entitlementEndsAt: new Date(Date.now() + 60 * MINUTE),
    });

    await runRouterHealthJob();
    await runRouterHealthJob();
    expect(routerAccessMock.kickUser).toHaveBeenCalledTimes(1);
    expect(routerAccessMock.kickUser).toHaveBeenCalledWith({
      routerId: 'router-1',
      username: 'SPAI-ABCD-EFGH',
    });
    expect(state.vouchers[0].routerReleasedAt).toBeInstanceOf(Date);
    expect(state.vouchers[1].routerReleasedAt).toBeNull();
  });
});
