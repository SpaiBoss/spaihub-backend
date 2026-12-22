import {
  activateOwnerAppRelease,
  createOwnerAppRelease,
  getActiveOwnerAppRelease,
  incrementAndGetActiveReleaseForDownload,
  listOwnerAppReleases,
  publicApkUrl,
  serializePublicRelease,
} from '../services/ownerAppRelease.js';

export async function getPublicOwnerApp(req, res) {
  const release = await getActiveOwnerAppRelease();
  res.json(serializePublicRelease(release));
}

export async function downloadPublicOwnerApp(req, res, next) {
  try {
    const release = await incrementAndGetActiveReleaseForDownload();
    if (!release) {
      return res.status(404).json({ error: 'No owner app release is available' });
    }
    const url = publicApkUrl(release.r2ObjectKey);
    if (!url) {
      return res.status(503).json({ error: 'Download is not configured' });
    }
    res.redirect(302, url);
  } catch (err) {
    next(err);
  }
}

export async function adminListOwnerAppReleases(req, res, next) {
  try {
    const rows = await listOwnerAppReleases();
    res.json({
      releases: rows.map((row) => ({
        id: row.id,
        versionLabel: row.versionLabel,
        r2ObjectKey: row.r2ObjectKey,
        releaseNotes: row.releaseNotes,
        isActive: row.isActive,
        downloadCount: row.downloadCount,
        publishedAt: row.publishedAt,
        updatedAt: row.updatedAt,
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function adminCreateOwnerAppRelease(req, res, next) {
  try {
    const { versionLabel, r2ObjectKey, releaseNotes, setActive } = req.body ?? {};
    const created = await createOwnerAppRelease({
      versionLabel,
      r2ObjectKey,
      releaseNotes,
      setActive,
    });
    res.status(201).json({ release: created });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    next(err);
  }
}

export async function adminActivateOwnerAppRelease(req, res, next) {
  try {
    const updated = await activateOwnerAppRelease(req.params.id);
    res.json({ release: updated });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    next(err);
  }
}