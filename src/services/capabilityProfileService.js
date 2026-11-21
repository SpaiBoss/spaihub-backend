import prisma from '../utils/prisma.js';
import {
  getProfile,
  listProfiles,
  applyProfileOverride,
  ProfileError,
} from '../adapters/profiles/index.js';
import { DEFAULT_PROFILE_BY_ADAPTER } from '../adapters/profiles/definitions.js';
import { CAPABILITY_KEYS } from '../adapters/capabilities.js';

const CACHE_TTL_MS = 30_000;
let cache = { at: 0, overrides: new Map() };

export function clearProfileCache() {
  cache = { at: 0, overrides: new Map() };
}

async function loadOverrides() {
  if (Date.now() - cache.at < CACHE_TTL_MS) return cache.overrides;
  const rows = await prisma.capabilityProfileOverride.findMany();
  cache = { at: Date.now(), overrides: new Map(rows.map((row) => [row.profileId, row])) };
  return cache.overrides;
}

function toOverride(row) {
  if (!row) return null;
  return { capabilities: row.capabilities ?? {}, flagVerification: row.flagVerification ?? {} };
}

/** Built-in profile with any admin correction applied. Null when the profile id is unknown. */
export async function getEffectiveProfile(profileId) {
  const base = getProfile(profileId);
  if (!base) return null;
  const overrides = await loadOverrides();
  return applyProfileOverride(base, toOverride(overrides.get(profileId)));
}

export async function listEffectiveProfiles() {
  const overrides = await loadOverrides();
  return listProfiles().map((profile) => {
    const row = overrides.get(profile.id);
    return {
      ...applyProfileOverride(profile, toOverride(row)),
      overridden: Boolean(row),
      overrideUpdatedAt: row?.updatedAt ?? null,
      overrideUpdatedByAdminId: row?.updatedByAdminId ?? null,
      overrideNote: row?.note ?? null,
    };
  });
}

function pickCapabilityPatch(input) {
  const out = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!CAPABILITY_KEYS.includes(key)) {
      throw new ProfileError(`Unknown capability "${key}"`);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Admin-only: correct a profile's flags (for example from lab results) and record who and when.
 * Optionally refreshes the stored capabilities of nodes on this profile. Nodes with their own
 * admin override are skipped.
 *
 * @param {{ id: string, email?: string|null }} admin
 * @param {string} profileId
 * @param {{ capabilities?: object, flagVerification?: object, note?: string|null, applyToNodes?: boolean }} patch
 */
export async function updateProfileFlags(admin, profileId, patch) {
  const base = getProfile(profileId);
  if (!base) throw new ProfileError(`Unknown profile "${profileId}"`, 'PROFILE_NOT_FOUND');

  const capabilityPatch = pickCapabilityPatch(patch.capabilities);
  const flagVerificationPatch = patch.flagVerification ?? {};
  if (!Object.keys(capabilityPatch).length && !Object.keys(flagVerificationPatch).length) {
    throw new ProfileError('Nothing to update');
  }

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.capabilityProfileOverride.findUnique({ where: { profileId } });
    const before = applyProfileOverride(base, toOverride(existing));

    const mergedCapabilities = { ...(existing?.capabilities ?? {}), ...capabilityPatch };
    const mergedFlagVerification = { ...(existing?.flagVerification ?? {}), ...flagVerificationPatch };

    // Validates keys and values; throws ProfileError / TypeError on bad input.
    const after = applyProfileOverride(base, {
      capabilities: mergedCapabilities,
      flagVerification: mergedFlagVerification,
    });

    await tx.capabilityProfileOverride.upsert({
      where: { profileId },
      create: {
        profileId,
        capabilities: mergedCapabilities,
        flagVerification: mergedFlagVerification,
        note: patch.note ?? null,
        updatedByAdminId: admin.id,
      },
      update: {
        capabilities: mergedCapabilities,
        flagVerification: mergedFlagVerification,
        note: patch.note ?? null,
        updatedByAdminId: admin.id,
      },
    });

    await tx.capabilityAudit.create({
      data: {
        scope: 'profile',
        targetId: profileId,
        before: { capabilities: before.capabilities, flagVerification: before.flagVerification },
        after: { capabilities: after.capabilities, flagVerification: after.flagVerification },
        note: patch.note ?? null,
        adminId: admin.id,
        adminEmail: admin.email ?? null,
      },
    });

    let nodesUpdated = 0;
    if (patch.applyToNodes) {
      const isDefault = DEFAULT_PROFILE_BY_ADAPTER[base.adapterType] === profileId;
      const updated = await tx.router.updateMany({
        where: {
          adapterType: base.adapterType,
          capabilitiesOverriddenAt: null,
          OR: isDefault
            ? [{ vendorProfile: profileId }, { vendorProfile: null }]
            : [{ vendorProfile: profileId }],
        },
        data: {
          capabilities: after.capabilities,
          capabilitiesVerifiedAt: after.capabilities.verification === 'lab-tested' ? new Date() : null,
        },
      });
      nodesUpdated = updated.count;
    }

    return { profile: after, nodesUpdated };
  });

  clearProfileCache();
  return result;
}
