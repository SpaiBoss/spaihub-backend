import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { releases: [] };

const prisma = {
  ownerAppRelease: {
    async findFirst({ where, orderBy }) {
      void orderBy;
      const rows = state.releases.filter((r) => {
        if (where.isActive !== undefined && r.isActive !== where.isActive) return false;
        return true;
      });
      return rows[0] ? { ...rows[0] } : null;
    },
    async findMany({ orderBy }) {
      void orderBy;
      return state.releases.map((r) => ({ ...r }));
    },
    async findUnique({ where }) {
      const row = state.releases.find((r) => r.id === where.id);
      return row ? { ...row } : null;
    },
    async create({ data }) {
      const row = {
        id: `rel-${state.releases.length + 1}`,
        downloadCount: 0,
        publishedAt: new Date(),
        updatedAt: new Date(),
        ...data,
      };
      state.releases.push(row);
      return { ...row };
    },
    async update({ where, data }) {
      const row = state.releases.find((r) => r.id === where.id);
      if (!row) throw new Error('missing');
      if (data.downloadCount?.increment) {
        row.downloadCount += data.downloadCount.increment;
      } else {
        Object.assign(row, data);
      }
      row.updatedAt = new Date();
      return { ...row };
    },
    async updateMany({ where, data }) {
      let count = 0;
      for (const row of state.releases) {
        if (where.isActive !== undefined && row.isActive !== where.isActive) continue;
        Object.assign(row, data);
        count++;
      }
      return { count };
    },
  },
  async $transaction(fn) {
    return fn(prisma);
  },
};

vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));

const {
  activateOwnerAppRelease,
  createOwnerAppRelease,
  incrementAndGetActiveReleaseForDownload,
  isValidOwnerAppR2Key,
  serializePublicRelease,
} = await import('../../src/services/ownerAppRelease.js');

describe('ownerAppRelease', () => {
  beforeEach(() => {
    state.releases = [];
    process.env.R2_PUBLIC_URL = 'https://cdn.example.com';
  });

  it('validates R2 object keys', () => {
    expect(isValidOwnerAppR2Key('owner-app/spaihub-owner-1.0.0.apk')).toBe(true);
    expect(isValidOwnerAppR2Key('logos/foo.png')).toBe(false);
  });

  it('activates one release and deactivates the previous', async () => {
    const a = await createOwnerAppRelease({
      versionLabel: '1.0.0',
      r2ObjectKey: 'owner-app/spaihub-owner-1.0.0.apk',
      setActive: true,
    });
    const b = await createOwnerAppRelease({
      versionLabel: '1.0.1',
      r2ObjectKey: 'owner-app/spaihub-owner-1.0.1.apk',
      setActive: false,
    });
    await activateOwnerAppRelease(b.id);
    expect(state.releases.find((r) => r.id === a.id).isActive).toBe(false);
    expect(state.releases.find((r) => r.id === b.id).isActive).toBe(true);
  });

  it('increments download count on active release', async () => {
    await createOwnerAppRelease({
      versionLabel: '1.0.0',
      r2ObjectKey: 'owner-app/spaihub-owner-1.0.0.apk',
      setActive: true,
    });
    const first = await incrementAndGetActiveReleaseForDownload();
    expect(first.downloadCount).toBe(1);
    const second = await incrementAndGetActiveReleaseForDownload();
    expect(second.downloadCount).toBe(2);
  });

  it('serializes unavailable when no active row', () => {
    expect(serializePublicRelease(null)).toEqual({ available: false });
  });
});