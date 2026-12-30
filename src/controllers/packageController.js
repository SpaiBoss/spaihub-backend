import prisma from '../utils/prisma.js';
import { normalizePackageDataCap, normalizeMaxSharedDevices } from '../utils/packageAccess.js';
import {
  assertPackageAllowed,
  getLocationPackageGating,
  PackageGatingError,
} from '../services/packageGating.js';
import { resolvePackageAccessClass } from '../services/accessClassPolicy.js';

async function verifyLocationOwnership(locationId, ownerId) {
  return prisma.location.findFirst({ where: { id: locationId, ownerId } });
}

function validatePackageInput({
  type,
  durationMinutes,
  priceXaf,
  dataCapMb,
  uploadSpeedMbPerSec,
  maxSharedDevices,
}) {
  if (!durationMinutes || durationMinutes <= 0) {
    return 'Duration must be greater than 0';
  }
  if (!priceXaf || priceXaf <= 0) {
    return 'Price must be greater than 0';
  }
  if (!uploadSpeedMbPerSec || uploadSpeedMbPerSec <= 0) {
    return 'Upload speed must be greater than 0';
  }
  if (uploadSpeedMbPerSec > 100) {
    return 'Upload speed cannot exceed 100 MB/s';
  }

  const shared = normalizeMaxSharedDevices(maxSharedDevices ?? 1);
  if (shared < 1 || shared > 20) {
    return 'Simultaneous devices must be between 1 and 20';
  }

  if (type === 'DATA_BASED') {
    if (!dataCapMb || dataCapMb <= 0) {
      return 'Download allowance is required for data-based packages';
    }
  }

  if (type === 'TIME_BASED' && dataCapMb != null && dataCapMb <= 0) {
    return 'Data cap must be greater than 0 when set';
  }

  return null;
}

export async function getPackages(req, res, next) {
  try {
    const { locationId } = req.params;
    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const packages = await prisma.package.findMany({
      where: { locationId },
      orderBy: { priceXaf: 'asc' },
    });

    res.json(packages);
  } catch (err) {
    next(err);
  }
}

/** GET /locations/:locationId/package-gating — what the package builder may offer. */
export async function getPackageGating(req, res, next) {
  try {
    const { locationId } = req.params;
    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }
    res.json(await getLocationPackageGating(locationId));
  } catch (err) {
    next(err);
  }
}

export async function createPackage(req, res, next) {
  try {
    const { locationId } = req.params;
    const {
      name,
      type = 'TIME_BASED',
      durationMinutes,
      priceXaf,
      dataCapMb,
      uploadSpeedMbPerSec = 1,
      maxSharedDevices = 1,
      accessClass,
    } = req.body;

    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Package name is required' });
    }

    if (!['TIME_BASED', 'DATA_BASED'].includes(type)) {
      return res.status(400).json({ error: 'Package type must be TIME_BASED or DATA_BASED' });
    }

    const parsed = {
      type,
      durationMinutes: Number(durationMinutes),
      priceXaf: Number(priceXaf),
      dataCapMb: normalizePackageDataCap(type, dataCapMb),
      uploadSpeedMbPerSec: Number(uploadSpeedMbPerSec),
      maxSharedDevices: normalizeMaxSharedDevices(maxSharedDevices),
    };

    const validationError = validatePackageInput(parsed);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    try {
      await assertPackageAllowed(locationId, parsed);
    } catch (err) {
      if (err instanceof PackageGatingError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code, gating: err.details?.options });
      }
      throw err;
    }

    let resolvedAccessClass = 'INTERNET_ONLY';
    try {
      resolvedAccessClass = await resolvePackageAccessClass(locationId, accessClass);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const pkg = await prisma.package.create({
      data: {
        locationId,
        name: name.trim(),
        type: parsed.type,
        durationMinutes: parsed.durationMinutes,
        priceXaf: parsed.priceXaf,
        dataCapMb: parsed.dataCapMb,
        uploadSpeedMbPerSec: parsed.uploadSpeedMbPerSec,
        maxSharedDevices: parsed.maxSharedDevices,
        accessClass: resolvedAccessClass,
      },
    });

    res.status(201).json(pkg);
  } catch (err) {
    next(err);
  }
}

export async function updatePackage(req, res, next) {
  try {
    const { locationId, packageId } = req.params;
    const { name, type, durationMinutes, priceXaf, dataCapMb, uploadSpeedMbPerSec, maxSharedDevices, accessClass } = req.body;

    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const existing = await prisma.package.findFirst({
      where: { id: packageId, locationId },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Package not found' });
    }

    const nextType = type ?? existing.type;
    const nextDuration = durationMinutes !== undefined ? Number(durationMinutes) : existing.durationMinutes;
    const nextPrice = priceXaf !== undefined ? Number(priceXaf) : existing.priceXaf;
    const nextDataCap =
      dataCapMb !== undefined
        ? normalizePackageDataCap(nextType, dataCapMb)
        : nextType !== existing.type
          ? normalizePackageDataCap(nextType, null)
          : existing.dataCapMb;
    const nextUploadSpeed =
      uploadSpeedMbPerSec !== undefined
        ? Number(uploadSpeedMbPerSec)
        : existing.uploadSpeedMbPerSec;
    const nextSharedDevices =
      maxSharedDevices !== undefined
        ? normalizeMaxSharedDevices(maxSharedDevices)
        : existing.maxSharedDevices;

    const validationError = validatePackageInput({
      type: nextType,
      durationMinutes: nextDuration,
      priceXaf: nextPrice,
      dataCapMb: nextDataCap,
      uploadSpeedMbPerSec: nextUploadSpeed,
      maxSharedDevices: nextSharedDevices,
    });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    try {
      await assertPackageAllowed(locationId, {
        type: nextType,
        dataCapMb: nextDataCap,
        uploadSpeedMbPerSec: nextUploadSpeed,
      });
    } catch (err) {
      if (err instanceof PackageGatingError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code, gating: err.details?.options });
      }
      throw err;
    }

    let nextAccessClass = existing.accessClass;
    if (accessClass !== undefined) {
      try {
        nextAccessClass = await resolvePackageAccessClass(locationId, accessClass);
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    const updated = await prisma.package.update({
      where: { id: packageId },
      data: {
        ...(name !== undefined && { name: name.trim() }),
        ...(type !== undefined && { type: nextType }),
        durationMinutes: nextDuration,
        priceXaf: nextPrice,
        dataCapMb: nextDataCap,
        uploadSpeedMbPerSec: nextUploadSpeed,
        maxSharedDevices: nextSharedDevices,
        accessClass: nextAccessClass,
      },
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

export async function setPackageActive(req, res, next) {
  try {
    const { locationId, packageId } = req.params;
    const isActive = req.body?.isActive;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive boolean is required' });
    }

    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const existing = await prisma.package.findFirst({
      where: { id: packageId, locationId },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Package not found' });
    }

    // Re-check capabilities when turning a package back on (routers may have changed).
    if (isActive) {
      try {
        await assertPackageAllowed(locationId, {
          type: existing.type,
          dataCapMb: existing.dataCapMb,
          uploadSpeedMbPerSec: existing.uploadSpeedMbPerSec,
        });
      } catch (err) {
        if (err instanceof PackageGatingError) {
          return res.status(err.statusCode).json({ error: err.message, code: err.code, gating: err.details?.options });
        }
        throw err;
      }
    }

    const updated = await prisma.package.update({
      where: { id: packageId },
      data: { isActive },
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** Soft-hide a package (legacy DELETE). Prefer PATCH .../status with isActive. */
export async function deactivatePackage(req, res, next) {
  req.body = { isActive: false };
  return setPackageActive(req, res, next);
}
