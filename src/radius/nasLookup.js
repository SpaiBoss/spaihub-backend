import prisma from '../utils/prisma.js';
import { decryptNodeSecret } from '../services/nodeSecrets.js';
import { ADAPTER_IDS } from '../adapters/types.js';

/**
 * Resolve a RADIUS NAS from NAS-Identifier (preferred) or NAS-IP-Address.
 * SpaiHub sets NAS-Identifier to the router id in the setup guide.
 *
 * @param {{ nasIdentifier?: string|null, nasIp?: string|null }} keys
 * @returns {Promise<{ router: object, secret: string }|null>}
 */
export async function lookupNas({ nasIdentifier, nasIp } = {}) {
  const id = String(nasIdentifier || '').trim();
  let router = null;

  if (id) {
    router = await prisma.router.findFirst({
      where: {
        id,
        isActive: true,
        adapterType: ADAPTER_IDS.RADIUS_GENERIC,
      },
    });
  }

  // Optional fallback: rare; source IP is unreliable under CGNAT so we do not key secrets by IP.
  if (!router && nasIp) {
    router = await prisma.router.findFirst({
      where: {
        isActive: true,
        adapterType: ADAPTER_IDS.RADIUS_GENERIC,
        mikrotikIp: String(nasIp),
      },
    });
  }

  if (!router?.radiusSecretRef) return null;

  let secret;
  try {
    secret = decryptNodeSecret(router.radiusSecretRef);
  } catch {
    return null;
  }

  return { router, secret };
}
