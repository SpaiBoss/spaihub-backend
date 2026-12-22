import prisma from '../utils/prisma.js';

const OWNER_APP_KEY_PREFIX = 'owner-app/';
const OWNER_APP_KEY_RE = /^owner-app\/[a-zA-Z0-9._-]+\.apk$/i;

export function isValidOwnerAppR2Key(key) {
  return Boolean(key && OWNER_APP_KEY_RE.test(String(key).trim()));
}

export function publicApkUrl(r2ObjectKey) {
  const base = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (!base || !r2ObjectKey) return null;
  return `${base}/${r2ObjectKey.replace(/^\/+/, '')}`;
}

export async function getActiveOwnerAppRelease() {
  return prisma.ownerAppRelease.findFirst({
    where: { isActive: true },
    orderBy: { publishedAt: 'desc' },
  });
}

export function serializePublicRelease(release) {
  if (!release) {
    return { available: false };
  }
  return {
    available: true,
    versionLabel: release.versionLabel,
    releaseNotes: release.releaseNotes,
    downloadCount: release.downloadCount,
    downloadPath: '/api/public/owner-app/download',
    publishedAt: release.publishedAt,
  };
}

export async function incrementAndGetActiveReleaseForDownload() {
  return prisma.$transaction(async (tx) => {
    const active = await tx.ownerAppRelease.findFirst({
      where: { isActive: true },
      orderBy: { publishedAt: 'desc' },
    });
    if (!active) return null;

    const updated = await tx.ownerAppRelease.update({
      where: { id: active.id },
      data: { downloadCount: { increment: 1 } },
    });
    return updated;
  });
}

export async function listOwnerAppReleases() {
  return prisma.ownerAppRelease.findMany({
    orderBy: [{ isActive: 'desc' }, { publishedAt: 'desc' }],
  });
}

export async function createOwnerAppRelease({ versionLabel, r2ObjectKey, releaseNotes, setActive }) {
  const version = String(versionLabel || '').trim();
  const key = String(r2ObjectKey || '').trim();
  if (!version) {
    throw Object.assign(new Error('versionLabel is required'), { statusCode: 400 });
  }
  if (!isValidOwnerAppR2Key(key)) {
    throw Object.assign(
      new Error(`r2ObjectKey must match ${OWNER_APP_KEY_PREFIX}name.apk`),
      { statusCode: 400 }
    );
  }

  return prisma.$transaction(async (tx) => {
    if (setActive) {
      await tx.ownerAppRelease.updateMany({ where: { isActive: true }, data: { isActive: false } });
    }
    return tx.ownerAppRelease.create({
      data: {
        versionLabel: version,
        r2ObjectKey: key,
        releaseNotes: releaseNotes?.trim() || null,
        isActive: Boolean(setActive),
        publishedAt: new Date(),
      },
    });
  });
}

export async function activateOwnerAppRelease(id) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.ownerAppRelease.findUnique({ where: { id } });
    if (!row) {
      throw Object.assign(new Error('Release not found'), { statusCode: 404 });
    }
    await tx.ownerAppRelease.updateMany({ where: { isActive: true }, data: { isActive: false } });
    return tx.ownerAppRelease.update({
      where: { id },
      data: { isActive: true },
    });
  });
}