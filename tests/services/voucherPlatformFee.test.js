import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state, prisma, kickUser } = vi.hoisted(() => {
  const state = {
    owners: new Map(),
    vouchers: [],
    transactions: [],
    ledger: [],
    packages: [],
    locations: [],
  };

  function copyOwner(owner) {
    return owner ? { ...owner } : null;
  }

  function snapshot() {
    return {
      owners: [...state.owners.entries()].map(([id, owner]) => [id, copyOwner(owner)]),
      vouchers: state.vouchers.map((row) => ({ ...row, package: row.package ? { ...row.package } : row.package })),
      transactions: state.transactions.map((row) => ({ ...row })),
      ledger: state.ledger.map((row) => ({ ...row })),
    };
  }

  function restore(saved) {
    state.owners = new Map(saved.owners);
    state.vouchers = saved.vouchers;
    state.transactions = saved.transactions;
    state.ledger = saved.ledger;
  }

  function matches(row, where) {
    if (!where) return true;
    return Object.entries(where).every(([key, expected]) => {
      if (key === 'location' && expected?.ownerId) return true;
      const value = row[key];
      if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
        if ('gte' in expected && new Date(value) < new Date(expected.gte)) return false;
        if ('lte' in expected && new Date(value) > new Date(expected.lte)) return false;
        if ('gt' in expected && !(new Date(value) > new Date(expected.gt))) return false;
        if ('not' in expected && value === expected.not) return false;
        if ('in' in expected && !expected.in.includes(value)) return false;
        return true;
      }
      return value === expected;
    });
  }

  function applyOwnerUpdate(owner, data) {
    const next = { ...owner };
    if (data.walletBalance && typeof data.walletBalance === 'object' && 'decrement' in data.walletBalance) {
      next.walletBalance = Number(owner.walletBalance) - Number(data.walletBalance.decrement);
    } else if (data.walletBalance !== undefined && typeof data.walletBalance !== 'object') {
      next.walletBalance = data.walletBalance;
    }
    if (data.vouchersEnabled !== undefined) next.vouchersEnabled = data.vouchersEnabled;
    if ('voucherAccessRequestedAt' in data) next.voucherAccessRequestedAt = data.voucherAccessRequestedAt;
    state.owners.set(owner.id, next);
    return next;
  }

  const prisma = {
    owner: {
      async findUnique({ where }) {
        return copyOwner(state.owners.get(where.id));
      },
      async update({ where, data }) {
        const owner = state.owners.get(where.id);
        if (!owner) throw new Error('Owner not found');
        return copyOwner(applyOwnerUpdate(owner, data));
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
        const row = state.vouchers.find((voucher) => voucher.id === where.id || voucher.code === where.code);
        if (!row) return null;
        return include?.package ? { ...row, package: { ...row.package } } : { ...row };
      },
      async findFirst({ where, include }) {
        const row = state.vouchers.find((voucher) => {
          if (where.code && voucher.code !== where.code) return false;
          if (where.locationId && voucher.locationId !== where.locationId) return false;
          if (where.status && voucher.status !== where.status) return false;
          return true;
        });
        if (!row) return null;
        return include?.package ? { ...row, package: { ...row.package } } : { ...row };
      },
      async findMany() {
        return state.vouchers.map((row) => ({ ...row, package: row.package }));
      },
      async create({ data, include }) {
        const row = {
          id: `voucher-${state.vouchers.length + 1}`,
          status: 'UNUSED',
          redeemedAt: null,
          redeemedMac: null,
          routerId: null,
          ...data,
          package: state.packages.find((pkg) => pkg.id === data.packageId) || null,
        };
        state.vouchers.push(row);
        return include ? { ...row } : row;
      },
      async update({ where, data }) {
        const row = state.vouchers.find((voucher) => voucher.id === where.id);
        Object.assign(row, data);
        return { ...row };
      },
      async count() {
        return 0;
      },
    },
    transaction: {
      async findMany({ where, select }) {
        return state.transactions.filter((row) => matches(row, where)).map((row) => {
          if (!select) return { ...row };
          return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
        });
      },
      async create({ data }) {
        const row = {
          id: `tx-${state.transactions.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        state.transactions.push(row);
        return row;
      },
      async aggregate({ where, _sum }) {
        const rows = state.transactions.filter((row) => matches(row, where));
        const sums = {};
        for (const field of Object.keys(_sum)) {
          sums[field] = rows.reduce((total, row) => total + Number(row[field] || 0), 0);
        }
        return { _sum: sums };
      },
      async count({ where }) {
        return state.transactions.filter((row) => matches(row, where)).length;
      },
      async groupBy({ by }) {
        const key = by[0];
        const seen = new Map();
        for (const row of state.transactions) {
          seen.set(row[key], (seen.get(row[key]) || 0) + 1);
        }
        return [...seen.entries()].map(([value, count]) => ({
          [key]: value,
          _count: { id: count },
        }));
      },
    },
    location: {
      async findFirst({ where }) {
        return state.locations.find((location) => location.id === where.id && location.ownerId === where.ownerId) || null;
      },
      async findMany() {
        return state.locations;
      },
    },
    package: {
      async findFirst({ where }) {
        return state.packages.find((pkg) => pkg.id === where.id && pkg.locationId === where.locationId) || null;
      },
      async findMany() {
        return state.packages.map((pkg) => ({ id: pkg.id, name: pkg.name }));
      },
    },
    router: {
      async findFirst({ where }) {
        if (where?.routerToken) {
          const owner = state.owners.get('owner-1');
          return {
            id: 'router-1',
            routerToken: where.routerToken,
            isActive: true,
            locationId: 'loc-1',
            location: {
              id: 'loc-1',
              ownerId: 'owner-1',
              isActive: true,
              owner: { status: owner?.status || 'ACTIVE' },
              maxDevicesPerAccessCode: 4,
            },
          };
        }
        if (where?.locationId) return { id: 'router-1' };
        return null;
      },
      async update() {
        return { id: 'router-1' };
      },
    },
    async $transaction(fn) {
      const saved = snapshot();
      try {
        return await fn(prisma);
      } catch (err) {
        restore(saved);
        throw err;
      }
    },
  };

  return { state, prisma, kickUser: vi.fn(async () => {}) };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));
vi.mock('../../src/services/routerAccess.js', () => ({
  kickUser,
  grantAccess: vi.fn(async () => {}),
}));

const { voucherPlatformFeeXaf, recordVoucherUse, settleHotspotVoucherLogins } = await import('../../src/services/voucherFee.js');
const { requestVoucherAccess } = await import('../../src/controllers/ownerController.js');
const { setOwnerVouchers } = await import('../../src/controllers/adminController.js');
const { createVouchers } = await import('../../src/controllers/voucherController.js');
const { redeemVoucher } = await import('../../src/controllers/portalController.js');
const { getOwnerStats } = await import('../../src/controllers/statsController.js');

const helpDir = join(dirname(fileURLToPath(import.meta.url)), '../../../frontend/src/help/articles');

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

function seedShop({ vouchersEnabled = false, wallet = 5000, requestedAt = null } = {}) {
  state.owners.set('owner-1', {
    id: 'owner-1',
    status: 'ACTIVE',
    walletBalance: wallet,
    vouchersEnabled,
    voucherAccessRequestedAt: requestedAt,
  });
  state.locations = [{ id: 'loc-1', ownerId: 'owner-1', name: 'Shop' }];
  state.packages = [{
    id: 'pkg-1',
    locationId: 'loc-1',
    name: 'Hour',
    priceXaf: 1000,
    durationMinutes: 60,
    maxSharedDevices: 4,
    isActive: true,
    type: 'TIME',
  }];
}

function seedVoucher(overrides = {}) {
  const pkg = state.packages[0];
  const voucher = {
    id: 'voucher-1',
    code: 'SPAI-ABCD-EFGH',
    pin: '1234',
    locationId: 'loc-1',
    packageId: 'pkg-1',
    status: 'UNUSED',
    faceValueXaf: 1000,
    expiresAt: null,
    redeemedAt: null,
    redeemedMac: null,
    package: pkg,
    ...overrides,
  };
  state.vouchers.push(voucher);
  return voucher;
}

describe('voucher platform fee', () => {
  beforeEach(() => {
    state.owners.clear();
    state.vouchers = [];
    state.transactions = [];
    state.ledger = [];
    state.packages = [];
    state.locations = [];
    kickUser.mockClear();
    delete process.env.PLATFORM_FEE_PERCENT;
  });

  it('charges the given percent of face value', () => {
    expect(voucherPlatformFeeXaf(10000, 10)).toBe(1000);
    expect(voucherPlatformFeeXaf(1000, 10)).toBe(100);
    expect(voucherPlatformFeeXaf(1000, 5)).toBe(50);
  });

  it('stores a voucher request only after the warning is confirmed', async () => {
    seedShop();
    const denied = resMock();
    await requestVoucherAccess(
      { owner: { id: 'owner-1' }, body: {} },
      denied,
      vi.fn(),
    );
    expect(denied.statusCode).toBe(400);
    expect(state.owners.get('owner-1').voucherAccessRequestedAt).toBeNull();

    const accepted = resMock();
    await requestVoucherAccess(
      { owner: { id: 'owner-1' }, body: { confirmed: true } },
      accepted,
      vi.fn(),
    );
    const requestedAt = state.owners.get('owner-1').voucherAccessRequestedAt;
    expect(accepted.body.pending).toBe(true);
    expect(requestedAt).toBeInstanceOf(Date);

    const again = resMock();
    await requestVoucherAccess(
      { owner: { id: 'owner-1' }, body: { confirmed: true } },
      again,
      vi.fn(),
    );
    expect(state.owners.get('owner-1').voucherAccessRequestedAt).toEqual(requestedAt);
  });

  it('refuses create and redeem until an admin enables vouchers', async () => {
    seedShop();
    seedVoucher();
    const created = resMock();
    await createVouchers(
      { owner: { id: 'owner-1' }, params: { locationId: 'loc-1' }, body: { packageId: 'pkg-1', quantity: 1 } },
      created,
      vi.fn(),
    );
    expect(created.statusCode).toBe(403);

    const redeemed = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: {
          code: 'SPAI-ABCD-EFGH',
          pin: '1234',
          deviceId: '11111111-1111-4111-8111-111111111111',
          macAddress: 'AA:BB:CC:DD:EE:01',
        },
      },
      redeemed,
      vi.fn(),
    );
    expect(redeemed.statusCode).toBe(403);
    expect(redeemed.body.error).toBe('voucherAskStaff');
    expect(state.transactions).toHaveLength(0);
    expect(state.owners.get('owner-1').walletBalance).toBe(5000);

    const enabled = resMock();
    await setOwnerVouchers(
      { params: { id: 'owner-1' }, body: { action: 'enable' } },
      enabled,
      vi.fn(),
    );
    expect(enabled.body.vouchersEnabled).toBe(true);
    expect(state.owners.get('owner-1').voucherAccessRequestedAt).toBeNull();
  });

  it('uses per-owner platform fee percent on first redeem', async () => {
    seedShop({ vouchersEnabled: true, wallet: 5000 });
    state.owners.get('owner-1').platformFeePercent = 5;
    seedVoucher();

    const res = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: { code: 'SPAI-ABCD-EFGH', pin: '1234', deviceId: '11111111-1111-4111-8111-111111111111' },
      },
      res,
      vi.fn(),
    );
    expect(res.statusCode).toBe(200);
    expect(state.owners.get('owner-1').walletBalance).toBe(4950);
    expect(state.transactions[0]).toMatchObject({ platformFeeXaf: 50 });
  });

  it('debits the fee once, leaves extra devices at zero, and ignores a reconnect', async () => {
    seedShop({ vouchersEnabled: true, wallet: 5000 });
    seedVoucher();
    const deviceA = '11111111-1111-4111-8111-111111111111';
    const deviceB = '22222222-2222-4222-8222-222222222222';

    const first = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: { code: 'SPAI-ABCD-EFGH', pin: '1234', deviceId: deviceA, macAddress: 'AA:BB:CC:DD:EE:01' },
      },
      first,
      vi.fn(),
    );
    expect(first.statusCode).toBe(200);
    expect(state.owners.get('owner-1').walletBalance).toBe(4900);
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0]).toMatchObject({
      amountXaf: 1000,
      platformFeeXaf: 100,
      ownerCreditXaf: 0,
    });
    expect(state.ledger[0]).toMatchObject({ type: 'VOUCHER_PLATFORM_FEE', amountXaf: -100 });

    const second = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: { code: 'SPAI-ABCD-EFGH', pin: '1234', deviceId: deviceB, macAddress: 'AA:BB:CC:DD:EE:02' },
      },
      second,
      vi.fn(),
    );
    expect(second.statusCode).toBe(200);
    expect(state.transactions).toHaveLength(2);
    expect(state.transactions[1]).toMatchObject({ amountXaf: 0, platformFeeXaf: 0, ownerCreditXaf: 0 });
    expect(state.owners.get('owner-1').walletBalance).toBe(4900);

    const again = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: { code: 'SPAI-ABCD-EFGH', pin: '1234', deviceId: deviceA, macAddress: 'AA:BB:CC:DD:EE:01' },
      },
      again,
      vi.fn(),
    );
    expect(again.body.message).toBe('Already connected');
    expect(state.transactions).toHaveLength(2);
  });

  it('leaves the wallet unchanged when it cannot cover the fee', async () => {
    seedShop({ vouchersEnabled: true, wallet: 50 });
    seedVoucher();
    const redeemed = resMock();
    await redeemVoucher(
      {
        params: { routerToken: 'token-1' },
        body: {
          code: 'SPAI-ABCD-EFGH',
          pin: '1234',
          deviceId: '11111111-1111-4111-8111-111111111111',
        },
      },
      redeemed,
      vi.fn(),
    );
    expect(redeemed.statusCode).toBe(403);
    expect(state.owners.get('owner-1').walletBalance).toBe(50);
    expect(state.transactions).toHaveLength(0);
    expect(state.vouchers[0].status).toBe('UNUSED');
  });

  it('charges a router login from hotspot-active once, and kicks when the wallet is short', async () => {
    seedShop({ vouchersEnabled: true, wallet: 5000 });
    seedVoucher({ code: 'SPAI-ROUT-ER01' });
    const router = {
      id: 'router-1',
      locationId: 'loc-1',
      location: { ownerId: 'owner-1' },
    };
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ROUT-ER01', mac: 'AA:BB:CC:DD:EE:03' }]);
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ROUT-ER01', mac: 'AA:BB:CC:DD:EE:03' }]);
    expect(state.transactions.filter((row) => row.amountXaf > 0)).toHaveLength(1);
    expect(state.owners.get('owner-1').walletBalance).toBe(4900);
    expect(kickUser).not.toHaveBeenCalled();

    state.owners.get('owner-1').walletBalance = 10;
    seedVoucher({ id: 'voucher-short', code: 'SPAI-ROUT-ER02', status: 'UNUSED' });
    await settleHotspotVoucherLogins(router, [{ username: 'SPAI-ROUT-ER02', mac: 'AA:BB:CC:DD:EE:04' }]);
    expect(kickUser).toHaveBeenCalledWith({
      routerId: 'router-1',
      username: 'SPAI-ROUT-ER02',
      macAddress: 'AA:BB:CC:DD:EE:04',
    });
    expect(state.owners.get('owner-1').walletBalance).toBe(10);
    expect(state.vouchers.find((row) => row.code === 'SPAI-ROUT-ER02').status).toBe('UNUSED');
  });

  it('fines 10000 XAF and suspends even when the wallet goes negative', async () => {
    seedShop({ vouchersEnabled: true, wallet: 200 });
    const res = resMock();
    await setOwnerVouchers(
      { params: { id: 'owner-1' }, body: { action: 'fine' } },
      res,
      vi.fn(),
    );
    expect(res.body).toMatchObject({ vouchersEnabled: false, finedXaf: 10000, walletBalance: -9800 });
    expect(state.ledger[0].note).toBe('Voucher misuse fine 10000 XAF');
  });

  it('counts a voucher face value once in gross stats', async () => {
    seedShop({ vouchersEnabled: true, wallet: 5000 });
    const now = new Date();
    state.transactions.push(
      {
        id: 'fee',
        ownerId: 'owner-1',
        voucherId: 'v1',
        packageId: 'pkg-1',
        subscriberPhone: 'VOUCHER',
        amountXaf: 1000,
        platformFeeXaf: 100,
        ownerCreditXaf: 0,
        status: 'SUCCESS',
        createdAt: now,
        sessionEnd: new Date(now.getTime() + 60000),
      },
      {
        id: 'extra-device',
        ownerId: 'owner-1',
        voucherId: 'v1',
        packageId: 'pkg-1',
        subscriberPhone: 'VOUCHER',
        amountXaf: 0,
        platformFeeXaf: 0,
        ownerCreditXaf: 0,
        status: 'SUCCESS',
        createdAt: now,
        sessionEnd: new Date(now.getTime() + 60000),
      },
      {
        id: 'legacy',
        ownerId: 'owner-1',
        voucherId: 'old',
        packageId: 'pkg-1',
        subscriberPhone: 'VOUCHER',
        amountXaf: 0,
        platformFeeXaf: 0,
        ownerCreditXaf: 0,
        status: 'SUCCESS',
        createdAt: now,
        sessionEnd: new Date(now.getTime() - 60000),
      },
    );
    const res = resMock();
    await getOwnerStats({ owner: { id: 'owner-1' } }, res, vi.fn());
    expect(res.body.todayRevenue).toBe(1000);
    expect(res.body.todayMix).toMatchObject({ momo: 0, voucher: 1000, voucherFee: 100 });
  });

  it('does not charge a legacy redeemed voucher again inside recordVoucherUse', async () => {
    seedShop({ vouchersEnabled: true, wallet: 5000 });
    const voucher = seedVoucher({ status: 'REDEEMED', redeemedAt: new Date(Date.now() - 10 * 60000) });
    const result = await recordVoucherUse(prisma, {
      voucher,
      ownerId: 'owner-1',
      locationId: 'loc-1',
      routerId: 'router-1',
      deviceId: '33333333-3333-4333-8333-333333333333',
      hotspotUsername: voucher.code,
      hotspotPin: voucher.pin,
      sessionStart: new Date(),
      sessionEnd: new Date(Date.now() + 60000),
    });
    expect(result).toMatchObject({ ok: true, charged: false, firstUse: false });
    expect(state.owners.get('owner-1').walletBalance).toBe(5000);
    expect(state.transactions[0].amountXaf).toBe(0);
  });

  it('states the request warning and one shared fee in owner Help', () => {
    const en = readFileSync(join(helpDir, 'en/vouchers-do-not-credit-wallet.md'), 'utf8');
    const fr = readFileSync(join(helpDir, 'fr/vouchers-do-not-credit-wallet.md'), 'utf8');
    expect(en).toContain('fine of 10,000 XAF plus suspension of vouchers by an admin');
    expect(en).toContain('share one fee');
    expect(fr).toContain('amende de 10 000 XAF');
    expect(fr).toContain('partagent une seule commission');
  });
});
