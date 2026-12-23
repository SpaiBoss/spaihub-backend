import path from 'path';
import {
  activateOwnerAppRelease,
  createOwnerAppRelease,
  getActiveOwnerAppRelease,
  incrementAndGetActiveReleaseForDownload,
  isValidOwnerAppR2Key,
  listOwnerAppReleases,
  publicApkUrl,
  serializePublicRelease,
} from '../services/ownerAppRelease.js';
import { isR2Configured, readR2Object } from '../services/objectStorage.js';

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
    const key = release.r2ObjectKey;
    if (!isValidOwnerAppR2Key(key)) {
      return res.status(500).json({ error: 'Invalid release configuration' });
    }

    if (isR2Configured()) {
      const object = await readR2Object(key);
      const filename = path.basename(key);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (object.contentLength) {
        res.setHeader('Content-Length', String(object.contentLength));
      }
      return object.body.pipe(res);
    }

    const url = publicApkUrl(key);
    if (!url) {
      return res.status(503).json({ error: 'Download is not configured' });
    }
    res.redirect(302, url);
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
      return res.status(404).json({ error: 'APK file not found' });
    }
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