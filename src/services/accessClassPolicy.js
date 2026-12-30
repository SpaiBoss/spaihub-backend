import prisma from '../utils/prisma.js';
import { isAccessClassesEnabled } from '../utils/portalPromoFlags.js';

const VALID = new Set(['INTERNET_ONLY', 'MEDIA_ONLY', 'COMBO']);

export async function resolvePackageAccessClass(locationId, requested) {
  const accessClass = VALID.has(requested) ? requested : 'INTERNET_ONLY';
  if (!isAccessClassesEnabled() || accessClass === 'INTERNET_ONLY') {
    return 'INTERNET_ONLY';
  }

  const engineering = await prisma.locationAccessEngineering.findUnique({
    where: { locationId },
  });

  if (!engineering || engineering.status !== 'ACTIVE') {
    throw new Error('Access engineering not active for this location');
  }

  const enabled = new Set(engineering.enabledAccessClasses || []);
  if (!enabled.has(accessClass)) {
    throw new Error(`Access class ${accessClass} is not enabled for this location`);
  }

  return accessClass;
}