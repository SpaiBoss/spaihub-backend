import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const tx = {
    capabilityProfileOverride: { findUnique: vi.fn(), upsert: vi.fn() },
    capabilityAudit: { create: vi.fn() },
    router: { updateMany: vi.fn() },
  };
  const prisma = {
    capabilityProfileOverride: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn) => fn(tx)),
  };
  return { prisma, tx };
});

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));

import {
  getEffectiveProfile,
  listEffectiveProfiles,
  updateProfileFlags,
  clearProfileCache,
} from '../../src/services/capabilityProfileService.js';

const { prisma, tx } = mocks;
const admin = { id: 'admin-1', email: 'admin@spaihub.test' };

beforeEach(() => {
  vi.clearAllMocks();
  clearProfileCache();
  prisma.capabilityProfileOverride.findMany.mockResolvedValue([]);
  tx.capabilityProfileOverride.findUnique.mockResolvedValue(null);
  tx.capabilityProfileOverride.upsert.mockResolvedValue({});
  tx.capabilityAudit.create.mockResolvedValue({});
  tx.router.updateMany.mockResolvedValue({ count: 0 });
});

describe('getEffectiveProfile', () => {
  it('returns null for an unknown profile', async () => {
    expect(await getEffectiveProfile('nope')).toBeNull();
  });

  it('merges a stored override over the built-in profile', async () => {
    prisma.capabilityProfileOverride.findMany.mockResolvedValue([
      { profileId: 'opnsense', capabilities: { perUserSpeed: 'hard' }, flagVerification: { perUserSpeed: 'lab-tested' } },
    ]);
    const profile = await getEffectiveProfile('opnsense');
    expect(profile.capabilities.perUserSpeed).toBe('hard');
    expect(profile.flagVerification.perUserSpeed).toBe('lab-tested');
  });

  it('lists all profiles and flags the overridden ones', async () => {
    prisma.capabilityProfileOverride.findMany.mockResolvedValue([
      { profileId: 'omada', capabilities: {}, flagVerification: {}, updatedAt: new Date(0), updatedByAdminId: 'a', note: 'x' },
    ]);
    const list = await listEffectiveProfiles();
    expect(list.find((p) => p.id === 'omada').overridden).toBe(true);
    expect(list.find((p) => p.id === 'mikrotik').overridden).toBe(false);
  });
});

describe('updateProfileFlags', () => {
  it('records the override and an audit row with who changed what', async () => {
    const result = await updateProfileFlags(admin, 'opnsense', {
      capabilities: { perUserSpeed: 'hard' },
      flagVerification: { perUserSpeed: 'lab-tested' },
      note: 'lab run 2026-11-21',
    });

    expect(result.profile.capabilities.perUserSpeed).toBe('hard');
    const upsert = tx.capabilityProfileOverride.upsert.mock.calls[0][0];
    expect(upsert.create.updatedByAdminId).toBe('admin-1');
    const audit = tx.capabilityAudit.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({
      scope: 'profile',
      targetId: 'opnsense',
      adminId: 'admin-1',
      adminEmail: 'admin@spaihub.test',
      note: 'lab run 2026-11-21',
    });
    expect(audit.before.capabilities.perUserSpeed).toBe('none');
    expect(audit.after.capabilities.perUserSpeed).toBe('hard');
    expect(tx.router.updateMany).not.toHaveBeenCalled();
  });

  it('rejects unknown profiles, unknown flags, bad values and empty patches', async () => {
    await expect(updateProfileFlags(admin, 'nope', { capabilities: { timeLimit: true } })).rejects.toThrow(/Unknown profile/);
    await expect(updateProfileFlags(admin, 'omada', { capabilities: { bogus: true } })).rejects.toThrow(/Unknown capability/);
    await expect(updateProfileFlags(admin, 'omada', { capabilities: { perUserSpeed: 'warp' } })).rejects.toThrow();
    await expect(updateProfileFlags(admin, 'omada', {})).rejects.toThrow(/Nothing to update/);
    expect(tx.capabilityProfileOverride.upsert).not.toHaveBeenCalled();
  });

  it('merges with an earlier override instead of replacing it', async () => {
    tx.capabilityProfileOverride.findUnique.mockResolvedValue({
      profileId: 'opnsense',
      capabilities: { perUserSpeed: 'hard' },
      flagVerification: {},
    });
    const result = await updateProfileFlags(admin, 'opnsense', { capabilities: { dataCap: 'accounting-fallback' } });
    expect(result.profile.capabilities.perUserSpeed).toBe('hard');
    expect(result.profile.capabilities.dataCap).toBe('accounting-fallback');
  });

  it('applyToNodes updates only nodes that are not individually overridden', async () => {
    tx.router.updateMany.mockResolvedValue({ count: 3 });
    const result = await updateProfileFlags(admin, 'omada', {
      capabilities: { perUserSpeed: 'hard' },
      applyToNodes: true,
    });
    expect(result.nodesUpdated).toBe(3);
    const call = tx.router.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ adapterType: 'radius-generic', capabilitiesOverriddenAt: null });
    expect(call.where.OR).toEqual([{ vendorProfile: 'omada' }]);
  });

  it('applyToNodes on a default profile also covers nodes with no vendorProfile', async () => {
    await updateProfileFlags(admin, 'mikrotik', { capabilities: { idleTimeout: true }, applyToNodes: true });
    const call = tx.router.updateMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([{ vendorProfile: 'mikrotik' }, { vendorProfile: null }]);
  });
});
