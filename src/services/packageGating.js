import { MIKROTIK_CAPABILITIES } from '../adapters/mikrotik/capabilities.js';
import { sellableCapabilities } from '../adapters/profiles/sellable.js';
import { DATA_CAP, PER_USER_SPEED } from '../adapters/capabilities.js';
import { DEFAULT_PROFILE_BY_ADAPTER, getProfile } from '../adapters/profiles/index.js';
import { getEffectiveProfile } from './capabilityProfileService.js';
import prisma from '../utils/prisma.js';

/**
 * Package gating: the package builder only offers what the location's routers can sell.
 * Existing MikroTik locations keep the full set. Unverified flags never count as sellable.
 */

export class PackageGatingError extends Error {
  constructor(message, code = 'PACKAGE_CAPABILITY', details = null) {
    super(message);
    this.name = 'PackageGatingError';
    this.code = code;
    this.statusCode = 422;
    this.details = details;
  }
}

/** Intersect capability values: booleans AND, enums take the weaker option. */
function intersectValue(key, a, b) {
  if (key === 'timeLimit' || key === 'idleTimeout' || key === 'forceDisconnect'
      || key === 'liveLimitChange' || key === 'interimAccounting') {
    return Boolean(a) && Boolean(b);
  }
  if (key === 'perUserSpeed') {
    const order = [PER_USER_SPEED.NONE, PER_USER_SPEED.THRESHOLD, PER_USER_SPEED.HARD];
    return order[Math.min(order.indexOf(a), order.indexOf(b))];
  }
  if (key === 'dataCap') {
    // Prefer the weaker enforcement: none < accounting-fallback < router
    const order = [DATA_CAP.NONE, DATA_CAP.ACCOUNTING_FALLBACK, DATA_CAP.ROUTER];
    return order[Math.min(order.indexOf(a), order.indexOf(b))];
  }
  if (key === 'antiTether') {
    return a === b ? a : 'none';
  }
  if (key === 'verification') {
    const order = ['unverified', 'reported', 'verified-docs', 'lab-tested'];
    return order[Math.min(order.indexOf(a), order.indexOf(b))];
  }
  return a;
}

function intersectSets(a, b) {
  const out = {};
  for (const key of Object.keys(a)) {
    out[key] = intersectValue(key, a[key], b[key]);
  }
  return out;
}

function intersectFlagVerification(a, b) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const out = {};
  for (const key of keys) {
    const left = a?.[key];
    const right = b?.[key];
    if (left && right) {
      const order = ['unverified', 'reported', 'verified-docs', 'lab-tested'];
      out[key] = order[Math.min(order.indexOf(left), order.indexOf(right))];
    } else if (left || right) {
      // A missing per-flag entry falls back to the profile verification later; keep the weaker known one.
      out[key] = left || right;
    }
  }
  return out;
}

/**
 * What a location can sell: intersection of every active router's sellable set.
 * No routers yet → MikroTik (packages before hardware, today's behaviour).
 *
 * @param {Array<{ capabilities?: object, vendorProfile?: string|null, adapterType?: string|null }>} routers
 * @param {Map<string, object>} [profilesById] optional preloaded effective profiles
 */
export function resolveLocationCapabilities(routers, profilesById = new Map()) {
  if (!routers?.length) {
    const profile = getProfile('mikrotik');
    return {
      capabilities: MIKROTIK_CAPABILITIES,
      flagVerification: {},
      sellable: sellableCapabilities(MIKROTIK_CAPABILITIES, {}),
      profileIds: ['mikrotik'],
      empty: true,
    };
  }

  let caps = null;
  let flags = null;
  const profileIds = [];

  for (const router of routers) {
    const adapterType = router.adapterType || 'mikrotik';
    const profileId = router.vendorProfile || DEFAULT_PROFILE_BY_ADAPTER[adapterType] || 'mikrotik';
    profileIds.push(profileId);
    const profile = profilesById.get(profileId) || getProfile(profileId);
    const capabilities = router.capabilities || profile?.capabilities || MIKROTIK_CAPABILITIES;
    const flagVerification = profile?.flagVerification || {};
    caps = caps ? intersectSets(caps, capabilities) : { ...capabilities };
    flags = flags ? intersectFlagVerification(flags, flagVerification) : { ...flagVerification };
  }

  return {
    capabilities: caps,
    flagVerification: flags,
    sellable: sellableCapabilities(caps, flags),
    profileIds: [...new Set(profileIds)],
    empty: false,
  };
}

/** UI + API notes derived from the sellable set. */
export function buildGatingNotes(sellable) {
  const notes = [];
  if (sellable.dataCap === DATA_CAP.ACCOUNTING_FALLBACK) {
    notes.push({ code: 'APPROXIMATE_CAP', message: 'Data caps on this location are approximate' });
  }
  if (sellable.perUserSpeed === PER_USER_SPEED.THRESHOLD) {
    notes.push({ code: 'SOFT_SPEED', message: 'Speed is a soft limit on this location' });
  }
  if (sellable.perUserSpeed === PER_USER_SPEED.NONE) {
    notes.push({ code: 'NO_SPEED', message: 'Per-user speed is not enforced on this location' });
  }
  if (sellable.antiTether === 'none') {
    notes.push({ code: 'NO_ANTI_TETHER', message: 'Anti-tethering is not available' });
  }
  return notes;
}

/**
 * What the package builder may offer. Pure: no I/O.
 * @param {object} sellable sellableCapabilities(...)
 */
export function packageOptionsFor(sellable) {
  // sellableCapabilities already forced unverified selling flags off.
  const timeOk = sellable.timeLimit === true;
  const dataOk = sellable.dataCap === DATA_CAP.ROUTER || sellable.dataCap === DATA_CAP.ACCOUNTING_FALLBACK;
  const speedOk = sellable.perUserSpeed === PER_USER_SPEED.HARD || sellable.perUserSpeed === PER_USER_SPEED.THRESHOLD;
  const antiTetherOk = sellable.antiTether !== 'none';

  return {
    timeBased: timeOk,
    dataBased: timeOk && dataOk,
    fairUseCap: dataOk,
    perUserSpeed: speedOk,
    antiTether: antiTetherOk,
    approximateCap: sellable.dataCap === DATA_CAP.ACCOUNTING_FALLBACK,
    softSpeed: sellable.perUserSpeed === PER_USER_SPEED.THRESHOLD,
    notes: buildGatingNotes(sellable),
  };
}

/**
 * Hard rules for create/update. Soft notes (approximate, soft speed) do not reject.
 *
 * @param {{ type: string, dataCapMb?: number|null, uploadSpeedMbPerSec?: number, antiTether?: boolean }} pkg
 * @param {ReturnType<typeof packageOptionsFor>} options
 * @returns {string|null} error message or null
 */
export function validatePackageAgainstOptions(pkg, options) {
  if (pkg.type === 'TIME_BASED' && !options.timeBased) {
    return 'Time-based packages need a router that can enforce a time limit';
  }
  if (pkg.type === 'DATA_BASED' && !options.dataBased) {
    return 'Data-based packages need a router that can enforce a data cap';
  }
  if (pkg.dataCapMb != null && pkg.dataCapMb > 0 && !options.fairUseCap) {
    return 'A data cap needs a router that can enforce a data allowance';
  }
  if (pkg.antiTether && !options.antiTether) {
    return 'Anti-tethering is not available on this location';
  }
  // Speed: when the location cannot enforce it, the value is stored but not sold as a tier.
  // Reject only an explicit "speed package" marker if we ever add one; uploadSpeed alone is fine.
  return null;
}

/**
 * Load active routers for a location and return gating for the package builder.
 */
export async function getLocationPackageGating(locationId) {
  const routers = await prisma.router.findMany({
    where: { locationId, isActive: true },
    select: {
      id: true,
      adapterType: true,
      vendorProfile: true,
      capabilities: true,
    },
  });

  const profilesById = new Map();
  for (const router of routers) {
    const adapterType = router.adapterType || 'mikrotik';
    const profileId = router.vendorProfile || DEFAULT_PROFILE_BY_ADAPTER[adapterType] || 'mikrotik';
    if (!profilesById.has(profileId)) {
      profilesById.set(profileId, (await getEffectiveProfile(profileId)) || getProfile(profileId));
    }
  }

  const resolved = resolveLocationCapabilities(routers, profilesById);
  const options = packageOptionsFor(resolved.sellable);
  return {
    ...options,
    capabilities: resolved.sellable,
    verification: resolved.capabilities.verification,
    profileIds: resolved.profileIds,
    routerCount: routers.length,
  };
}

/**
 * Assert a package input is allowed. Throws PackageGatingError.
 */
export async function assertPackageAllowed(locationId, pkg) {
  const options = await getLocationPackageGating(locationId);
  const error = validatePackageAgainstOptions(pkg, options);
  if (error) {
    throw new PackageGatingError(error, 'PACKAGE_CAPABILITY', { options });
  }
  return options;
}

/**
 * Matrix helper used by tests: can this profile sell this package shape?
 * @param {string} profileId
 * @param {{ type: string, dataCapMb?: number|null, antiTether?: boolean }} pkg
 */
export function canProfileSell(profileId, pkg) {
  const profile = getProfile(profileId);
  if (!profile) return { ok: false, reason: 'unknown profile' };
  const sellable = sellableCapabilities(profile.capabilities, profile.flagVerification);
  const options = packageOptionsFor(sellable);
  const error = validatePackageAgainstOptions(pkg, options);
  return { ok: !error, reason: error, options, sellable };
}
