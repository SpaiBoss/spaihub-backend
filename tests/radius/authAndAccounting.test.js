import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    router: { findFirst: vi.fn(), findUnique: vi.fn() },
    transaction: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    usageRecord: { create: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { handleAccessRequest } from '../../src/radius/authHandler.js';
import { handleAccountingRequest } from '../../src/radius/accountingHandler.js';
import { processRadiusPacket } from '../../src/radius/processPacket.js';
import {
  encodeAccessRequest,
  encodeAccountingRequest,
  decodeWithSecret,
  verifyRequestMessageAuthenticator,
} from '../../src/radius/packet.js';
import { encryptNodeSecret } from '../../src/services/nodeSecrets.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';
import { BUILT_IN_PROFILES } from '../../src/adapters/profiles/definitions.js';

const { prisma } = mocks;
const SECRET = 'lab-shared-secret-ok';
const KEY = 'ab'.repeat(32);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NODE_SECRETS_ENCRYPTION_KEY = KEY;
  prisma.usageRecord.findMany.mockResolvedValue([]);
  prisma.transaction.findMany.mockResolvedValue([]);
  prisma.router.findUnique.mockResolvedValue(null);
});

const router = {
  id: 'router-radius-1',
  adapterType: 'radius-generic',
  vendorProfile: 'omada',
  capabilities: BUILT_IN_PROFILES.omada.capabilities,
  radiusSecretRef: null,
  isActive: true,
};

describe('handleAccessRequest', () => {
  it('Accepts a valid pin with Session-Timeout and Rejects bad pin / no session', async () => {
    const future = new Date(Date.now() + 20 * 60 * 1000);
    prisma.transaction.findFirst.mockResolvedValue({
      id: 'tx1',
      hotspotUsername: '670000000',
      hotspotPin: '654321',
      status: 'SUCCESS',
      sessionEnd: future,
      package: { dataCapMb: null, uploadSpeedMbPerSec: 1 },
      enforcementMode: 'NONE',
    });

    const ok = await handleAccessRequest({
      router,
      attributes: { 'User-Name': '670000000', 'User-Password': '654321' },
    });
    expect(ok.code).toBe('Access-Accept');
    expect(ok.attributes['Session-Timeout']).toBeGreaterThan(0);

    const bad = await handleAccessRequest({
      router,
      attributes: { 'User-Name': '670000000', 'User-Password': '000000' },
    });
    expect(bad.code).toBe('Access-Reject');
    expect(bad.reason).toBe('BAD_PASSWORD');

    prisma.transaction.findFirst.mockResolvedValue(null);
    const missing = await handleAccessRequest({
      router,
      attributes: { 'User-Name': 'x', 'User-Password': 'y' },
    });
    expect(missing.code).toBe('Access-Reject');
  });
});

describe('handleAccountingRequest', () => {
  it('ingests start/interim/stop idempotently', async () => {
    prisma.transaction.findFirst.mockResolvedValue({ id: 'tx1', subscriberMac: null, routerSessionId: null });
    prisma.usageRecord.create.mockResolvedValue({});
    prisma.transaction.update.mockResolvedValue({});

    const r1 = await handleAccountingRequest({
      router,
      attributes: {
        'User-Name': '670000000',
        'Acct-Status-Type': 'Interim-Update',
        'Acct-Session-Id': 'S1',
        'Acct-Session-Time': 60,
        'Acct-Input-Octets': 10,
        'Acct-Output-Octets': 20,
      },
    });
    expect(r1.code).toBe('Accounting-Response');
    expect(r1.inserted).toBe(true);
    expect(prisma.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tx1' },
        data: expect.objectContaining({ routerSessionId: 'S1' }),
      })
    );

    prisma.usageRecord.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    const r2 = await handleAccountingRequest({
      router,
      attributes: {
        'User-Name': '670000000',
        'Acct-Status-Type': 'Interim-Update',
        'Acct-Session-Id': 'S1',
        'Acct-Session-Time': 60,
        'Acct-Input-Octets': 10,
        'Acct-Output-Octets': 20,
      },
    });
    expect(r2.duplicate).toBe(true);
  });
});

describe('processRadiusPacket (UDP path without binding)', () => {
  beforeEach(() => {
    router.radiusSecretRef = encryptNodeSecret(SECRET);
    prisma.router.findFirst.mockResolvedValue(router);
  });

  it('drops packets without Message-Authenticator', async () => {
    const radius = (await import('radius')).default;
    const raw = radius.encode({
      code: 'Access-Request',
      secret: SECRET,
      identifier: 1,
      attributes: {
        'User-Name': '670000000',
        'NAS-Identifier': router.id,
        // no MA, no password needed for drop check
      },
    });
    expect(await processRadiusPacket(raw)).toBeNull();
  });

  it('Accepts a well-formed Access-Request with MA for a valid session', async () => {
    const future = new Date(Date.now() + 15 * 60 * 1000);
    prisma.transaction.findFirst.mockResolvedValue({
      id: 'tx1',
      hotspotUsername: '670000000',
      hotspotPin: '111222',
      status: 'SUCCESS',
      sessionEnd: future,
      package: { dataCapMb: null, uploadSpeedMbPerSec: 1 },
      enforcementMode: 'NONE',
    });

    const raw = encodeAccessRequest({
      secret: SECRET,
      attributes: {
        'User-Name': '670000000',
        'User-Password': '111222',
        'NAS-Identifier': router.id,
      },
    });
    expect(verifyRequestMessageAuthenticator(raw, SECRET)).toBe(true);

    const response = await processRadiusPacket(raw);
    expect(Buffer.isBuffer(response)).toBe(true);
    const decoded = decodeWithSecret(response, SECRET);
    expect(decoded.code).toBe('Access-Accept');
    expect(decoded.attributes['Session-Timeout']).toBeGreaterThan(0);
    expect(decoded.attributes['Message-Authenticator']).toBeTruthy();
  });

  it('answers Accounting-Request', async () => {
    prisma.transaction.findFirst.mockResolvedValue({ id: 'tx1' });
    prisma.usageRecord.create.mockResolvedValue({});

    const raw = encodeAccountingRequest({
      secret: SECRET,
      attributes: {
        'User-Name': '670000000',
        'NAS-Identifier': router.id,
        'Acct-Status-Type': 'Start',
        'Acct-Session-Id': 'abc',
      },
    });
    const response = await processRadiusPacket(raw);
    const decoded = decodeWithSecret(response, SECRET);
    expect(decoded.code).toBe('Accounting-Response');
  });
});
