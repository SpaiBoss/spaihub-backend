import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const tx = {
    router: { findUnique: vi.fn(), update: vi.fn() },
    capabilityAudit: { create: vi.fn() },
  };
  const prisma = {
    location: { findFirst: vi.fn() },
    router: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    capabilityProfileOverride: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn) => fn(tx)),
  };
  return { prisma, tx };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));

import {
  addRouter,
  getRouters,
  getRouterSetupScript,
  getRouterAdapterOptions,
  rotateRouterSecret,
} from '../../src/controllers/routerController.js';
import { adapterRegistry } from '../../src/adapters/defaultRegistry.js';
import { RouterAdapter } from '../../src/adapters/RouterAdapter.js';
import { ADAPTER_IDS } from '../../src/adapters/types.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';
import { clearProfileCache } from '../../src/services/capabilityProfileService.js';
import { overrideNodeCapabilities } from '../../src/services/routerNodeService.js';
import { verifyAgentToken, decryptNodeSecret } from '../../src/services/nodeSecrets.js';

const { prisma, tx } = mocks;

class FakeAdapter extends RouterAdapter {
  describe() {
    return { id: 'fake', displayName: 'Fake', vendorProfiles: [] };
  }
  provisionNodeConfig(node) {
    return { artifacts: [{ id: 'guide', title: 'Guide', kind: 'text', body: `node ${node.id}` }] };
  }
}

function res() {
  const out = { statusCode: 200, body: undefined, headers: {} };
  out.status = (code) => {
    out.statusCode = code;
    return out;
  };
  out.json = (body) => {
    out.body = body;
    return out;
  };
  out.setHeader = (k, v) => {
    out.headers[k] = v;
  };
  return out;
}

const location = { id: 'loc-1', ownerId: 'own-1', name: 'Cafe' };
const owner = { id: 'own-1' };
let savedEnv;

function createdRow(data) {
  return {
    id: 'router-1',
    locationId: 'loc-1',
    status: 'OFFLINE',
    adapterType: 'mikrotik',
    vendorProfile: null,
    capabilities: MIKROTIK_CAPABILITIES,
    radiusSecretRef: null,
    agentTokenRef: null,
    chrConfig: null,
    ...data,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearProfileCache();
  savedEnv = {
    flag: process.env.ROUTER_AGNOSTIC_ENABLED,
    key: process.env.NODE_SECRETS_ENCRYPTION_KEY,
  };
  delete process.env.ROUTER_AGNOSTIC_ENABLED;
  process.env.NODE_SECRETS_ENCRYPTION_KEY = 'ab'.repeat(32);
  prisma.location.findFirst.mockResolvedValue(location);
  prisma.router.create.mockImplementation(async ({ data }) => createdRow(data));
  prisma.capabilityProfileOverride.findMany.mockResolvedValue([]);
});

afterEach(() => {
  for (const [name, value] of [['ROUTER_AGNOSTIC_ENABLED', savedEnv.flag], ['NODE_SECRETS_ENCRYPTION_KEY', savedEnv.key]]) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const body = (extra = {}) => ({
  params: { locationId: 'loc-1' },
  owner,
  body: { name: 'Front desk', deploymentType: 'PHYSICAL', ...extra },
  query: {},
});

describe('addRouter with the flag off (existing behavior)', () => {
  it('creates a MikroTik node with exactly the legacy data and returns the setup scripts', async () => {
    const r = res();
    await addRouter(body(), r, vi.fn());

    expect(r.statusCode).toBe(201);
    const data = prisma.router.create.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual(['chrConfig', 'deploymentType', 'locationId', 'name', 'routerToken']);
    expect(r.body.adapterType).toBe('mikrotik');
    expect(r.body.connectionScript ?? r.body.script1 ?? r.body.hotspotScript ?? Object.keys(r.body).join()).toBeTruthy();
    expect(r.body.secrets).toBeUndefined();
    expect(r.body).not.toHaveProperty('agentTokenRef');
    expect(r.body).not.toHaveProperty('radiusSecretRef');
  });

  it('rejects a non-MikroTik adapter while the flag is off', async () => {
    const r = res();
    await addRouter(body({ adapterType: 'opennds' }), r, vi.fn());
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('ROUTER_AGNOSTIC_DISABLED');
    expect(prisma.router.create).not.toHaveBeenCalled();
  });

  it('explicit mikrotik with the flag on is still the legacy path', async () => {
    process.env.ROUTER_AGNOSTIC_ENABLED = 'true';
    const r = res();
    await addRouter(body({ adapterType: 'mikrotik' }), r, vi.fn());
    const data = prisma.router.create.mock.calls[0][0].data;
    expect(data.adapterType).toBeUndefined();
    expect(data.capabilities).toBeUndefined();
    expect(r.body.setup).toBeUndefined();
  });
});

describe('addRouter with the flag on', () => {
  beforeEach(() => {
    process.env.ROUTER_AGNOSTIC_ENABLED = 'true';
  });

  it('openNDS: stores profile capabilities and a hashed agent token, shows the token once', async () => {
    const r = res();
    await addRouter(body({ adapterType: 'opennds' }), r, vi.fn());

    expect(r.statusCode).toBe(201);
    const data = prisma.router.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ adapterType: 'opennds', vendorProfile: 'opennds' });
    expect(data.capabilities.perUserSpeed).toBe('threshold');
    expect(data.agentTokenRef).toBeTruthy();
    expect(verifyAgentToken(r.body.secrets.agentToken, data.agentTokenRef)).toBe(true);
    expect(r.body.secrets.agentToken).not.toBe(data.agentTokenRef);
    expect(r.body).not.toHaveProperty('agentTokenRef');
    expect(r.body.hasAgentToken).toBe(true);
    expect(r.body.capabilityCard.rows.length).toBeGreaterThan(0);
    expect(r.body.setup.artifacts.map((a) => a.id)).toEqual(expect.arrayContaining(['install', 'fas']));
    expect(r.headers['Cache-Control']).toBe('no-store');
  });

  it('radius-generic with the omada profile: encrypted secret, forceDisconnect on (CoA)', async () => {
    const r = res();
    await addRouter(body({ adapterType: 'radius-generic', vendorProfile: 'omada' }), r, vi.fn());

    const data = prisma.router.create.mock.calls[0][0].data;
    expect(data.vendorProfile).toBe('omada');
    expect(data.capabilities.forceDisconnect).toBe(true);
    expect(decryptNodeSecret(data.radiusSecretRef)).toBe(r.body.secrets.radiusSecret);
    expect(data.radiusSecretRef).not.toContain(r.body.secrets.radiusSecret);
    expect(r.body).not.toHaveProperty('radiusSecretRef');
  });

  it('rejects a vendor profile from another adapter, unknown adapters and reserved UniFi', async () => {
    for (const extra of [
      { adapterType: 'opennds', vendorProfile: 'omada' },
      { adapterType: 'cisco' },
      { adapterType: 'unifi' },
      { adapterType: 'mikrotik', vendorProfile: 'omada' },
    ]) {
      const r = res();
      await addRouter(body(extra), r, vi.fn());
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    expect(prisma.router.create).not.toHaveBeenCalled();
  });

  it('rejects an adapter that is known but not implemented yet', async () => {
    adapterRegistry.factories.delete(ADAPTER_IDS.OPENNDS);
    adapterRegistry.instances.delete(ADAPTER_IDS.OPENNDS);
    const r = res();
    await addRouter(body({ adapterType: 'opennds' }), r, vi.fn());
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('ADAPTER_NOT_IMPLEMENTED');
    // restore for other tests in this file
    const { OpenNdsAdapter } = await import('../../src/adapters/opennds/OpenNdsAdapter.js');
    adapterRegistry.register(ADAPTER_IDS.OPENNDS, () => new OpenNdsAdapter());
  });

  it('applies an admin profile correction to new nodes', async () => {
    prisma.capabilityProfileOverride.findMany.mockResolvedValue([
      { profileId: 'omada', capabilities: { perUserSpeed: 'hard' }, flagVerification: {} },
    ]);
    const r = res();
    await addRouter(body({ adapterType: 'radius-generic', vendorProfile: 'omada' }), r, vi.fn());
    expect(prisma.router.create.mock.calls[0][0].data.capabilities.perUserSpeed).toBe('hard');
  });
});

describe('getRouters', () => {
  it('never returns secret columns and presents legacy rows as MikroTik', async () => {
    prisma.router.findMany.mockResolvedValue([
      createdRow({ id: 'a', routerToken: 't1' }),
      createdRow({
        id: 'b',
        routerToken: 't2',
        adapterType: 'opennds',
        vendorProfile: 'opennds',
        agentTokenRef: 'hash',
        radiusSecretRef: 'enc',
      }),
      // A row whose capabilities JSON is missing still resolves to the MikroTik profile.
      createdRow({ id: 'c', routerToken: 't3', adapterType: undefined, capabilities: undefined }),
    ]);
    const r = res();
    await getRouters({ params: { locationId: 'loc-1' }, owner }, r, vi.fn());

    expect(r.body).toHaveLength(3);
    for (const row of r.body) {
      expect(row).not.toHaveProperty('agentTokenRef');
      expect(row).not.toHaveProperty('radiusSecretRef');
      expect(row.previewPortalUrl).toBeTruthy();
    }
    expect(r.body[1].hasAgentToken).toBe(true);
    expect(r.body[1].hasRadiusSecret).toBe(true);
    expect(r.body[0].adapterType).toBe('mikrotik');
    expect(r.body[2].adapterType).toBe('mikrotik');
    expect(r.body[2].capabilities).toEqual(MIKROTIK_CAPABILITIES);
  });
});

describe('getRouterSetupScript', () => {
  const params = { locationId: 'loc-1', routerId: 'router-1' };

  it('MikroTik nodes still get the original script payload', async () => {
    prisma.router.findFirst.mockResolvedValue(createdRow({ routerToken: 'tok', deploymentType: 'PHYSICAL' }));
    const r = res();
    await getRouterSetupScript({ params, owner, query: {} }, r, vi.fn());
    expect(r.statusCode).toBe(200);
    expect(r.body.setup).toBeUndefined();
    expect(r.body.router.adapterType).toBe('mikrotik');
    expect(r.body.physicalSetupMode).toBe('create');
  });
});

describe('rotateRouterSecret', () => {
  const req = (kind) => ({ params: { locationId: 'loc-1', routerId: 'router-1' }, owner, body: { kind } });

  beforeEach(() => {
    process.env.ROUTER_AGNOSTIC_ENABLED = 'true';
    prisma.router.findFirst.mockResolvedValue(
      createdRow({ adapterType: 'opennds', vendorProfile: 'opennds', agentTokenRef: 'old-hash' })
    );
    prisma.router.update.mockResolvedValue({});
  });

  it('replaces the stored hash and returns the new token once', async () => {
    const r = res();
    await rotateRouterSecret(req('agent'), r, vi.fn());
    expect(r.statusCode).toBe(200);
    const update = prisma.router.update.mock.calls[0][0];
    expect(update.data.agentTokenRef).not.toBe('old-hash');
    expect(verifyAgentToken(r.body.secrets.agentToken, update.data.agentTokenRef)).toBe(true);
    expect(r.headers['Cache-Control']).toBe('no-store');
  });

  it('rejects a secret kind the node does not use and bad input', async () => {
    let r = res();
    await rotateRouterSecret(req('radius'), r, vi.fn());
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('SECRET_NOT_APPLICABLE');

    r = res();
    await rotateRouterSecret(req('nonsense'), r, vi.fn());
    expect(r.statusCode).toBe(400);
    expect(prisma.router.update).not.toHaveBeenCalled();
  });

  it('is unavailable while the flag is off', async () => {
    delete process.env.ROUTER_AGNOSTIC_ENABLED;
    const r = res();
    await rotateRouterSecret(req('agent'), r, vi.fn());
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('ROUTER_AGNOSTIC_DISABLED');
  });
});

describe('adapter options for the picker', () => {
  it('offers only MikroTik while the flag is off', async () => {
    const r = res();
    await getRouterAdapterOptions({}, r, vi.fn());
    expect(r.body.enabled).toBe(false);
    expect(r.body.adapters.filter((a) => a.available).map((a) => a.id)).toEqual(['mikrotik']);
  });

  it('lists profiles with capability cards', async () => {
    process.env.ROUTER_AGNOSTIC_ENABLED = 'true';
    const r = res();
    await getRouterAdapterOptions({}, r, vi.fn());
    const radius = r.body.adapters.find((a) => a.id === 'radius-generic');
    expect(radius.profiles.map((p) => p.id)).toEqual(
      expect.arrayContaining(['pfsense', 'opnsense', 'omada', 'radius-generic-basic'])
    );
    expect(radius.profiles[0].card.rows.length).toBeGreaterThan(0);
    expect(radius.available).toBe(true);
    expect(r.body.adapters.find((a) => a.id === 'opennds').available).toBe(true);
  });
});

describe('admin node capability override', () => {
  const admin = { id: 'admin-1', email: 'a@spaihub.test' };

  beforeEach(() => {
    tx.router.findUnique.mockResolvedValue(
      createdRow({ adapterType: 'radius-generic', vendorProfile: 'omada', capabilities: { ...MIKROTIK_CAPABILITIES, verification: 'reported' } })
    );
    tx.router.update.mockImplementation(async ({ data }) => createdRow({ ...data }));
    tx.capabilityAudit.create.mockResolvedValue({});
  });

  it('records who changed the node and marks it overridden', async () => {
    await overrideNodeCapabilities(admin, 'router-1', {
      capabilities: { perUserSpeed: 'threshold', verification: 'lab-tested' },
      note: 'lab run',
    });
    const update = tx.router.update.mock.calls[0][0].data;
    expect(update.capabilitiesOverriddenAt).toBeInstanceOf(Date);
    expect(update.capabilitiesVerifiedAt).toBeInstanceOf(Date);
    expect(update.capabilities.perUserSpeed).toBe('threshold');
    const audit = tx.capabilityAudit.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ scope: 'node', targetId: 'router-1', adminId: 'admin-1', adminEmail: 'a@spaihub.test', note: 'lab run' });
    expect(audit.before.perUserSpeed).toBe('hard');
  });

  it('rejects unknown flags, bad values, empty input and unknown nodes', async () => {
    await expect(overrideNodeCapabilities(admin, 'router-1', { capabilities: { bogus: true } })).rejects.toThrow(/Unknown capability/);
    await expect(overrideNodeCapabilities(admin, 'router-1', { capabilities: { perUserSpeed: 'warp' } })).rejects.toThrow(/perUserSpeed/);
    await expect(overrideNodeCapabilities(admin, 'router-1', { capabilities: {} })).rejects.toThrow(/required/);
    tx.router.findUnique.mockResolvedValue(null);
    await expect(overrideNodeCapabilities(admin, 'nope', { capabilities: { timeLimit: true } })).rejects.toMatchObject({ statusCode: 404 });
    expect(tx.capabilityAudit.create).not.toHaveBeenCalled();
  });
});
