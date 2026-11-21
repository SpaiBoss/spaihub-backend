import prisma from '../utils/prisma.js';
import { ADAPTER_IDS } from '../adapters/types.js';

const CACHE_MS = Number(process.env.RADIUS_ALLOWLIST_CACHE_SEC || 60) * 1000;

let cache = { loadedAt: 0, byRouterId: new Map() };

function enforce() {
  const raw = String(process.env.RADIUS_ENFORCE_CLIENT_IP ?? 'false').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

export function isClientIpEnforced() {
  return enforce();
}

async function refreshIfStale() {
  const now = Date.now();
  if (now - cache.loadedAt < CACHE_MS) return;
  const rows = await prisma.router.findMany({
    where: { isActive: true, adapterType: ADAPTER_IDS.RADIUS_GENERIC },
    select: {
      id: true,
      radiusClientIp: true,
      wireguardTunnelIp: true,
      mikrotikIp: true,
    },
  });
  const byRouterId = new Map();
  for (const row of rows) {
    const ips = new Set();
    for (const ip of [row.radiusClientIp, row.wireguardTunnelIp, row.mikrotikIp]) {
      const t = String(ip || '').trim();
      if (t) ips.add(t);
    }
    byRouterId.set(row.id, ips);
  }
  cache = { loadedAt: now, byRouterId };
}

/**
 * @param {string} routerId
 * @param {string} sourceIp
 * @returns {Promise<boolean>} true if allowed (or enforcement off / no list configured)
 */
export async function isRadiusClientIpAllowed(routerId, sourceIp) {
  if (!enforce()) return true;
  await refreshIfStale();
  const allowed = cache.byRouterId.get(routerId);
  if (!allowed || allowed.size === 0) return true;
  const ip = String(sourceIp || '').trim();
  return allowed.has(ip);
}

/** Test helper */
export function _resetAllowlistCacheForTests() {
  cache = { loadedAt: 0, byRouterId: new Map() };
}