import {
  validateCapabilitySet,
  buildCapabilitySet,
  EMPTY_CAPABILITIES,
  CAPABILITY_KEYS,
} from '../capabilities.js';
import { ADAPTER_IDS } from '../types.js';
import { BUILT_IN_PROFILES, DEFAULT_PROFILE_BY_ADAPTER } from './definitions.js';
export * from './sellable.js';
export { buildCapabilityCard } from './card.js';
export { BUILT_IN_PROFILES, DEFAULT_PROFILE_BY_ADAPTER } from './definitions.js';

export class ProfileError extends Error {
  constructor(message, code = 'PROFILE_INVALID') {
    super(message);
    this.name = 'ProfileError';
    this.code = code;
    this.statusCode = 400;
  }
}

export function listProfiles() {
  return Object.values(BUILT_IN_PROFILES);
}

/** @param {string} id */
export function getProfile(id) {
  return BUILT_IN_PROFILES[id] ?? null;
}

/**
 * Resolve the profile for a node request. A vendor profile must belong to the adapter. When no
 * vendor profile is given the adapter's default profile is used.
 *
 * @param {{ adapterType?: string|null, vendorProfile?: string|null }} input
 * @returns {import('./definitions.js').CapabilityProfile}
 */
export function resolveProfile({ adapterType, vendorProfile } = {}) {
  const adapter = adapterType || ADAPTER_IDS.MIKROTIK;

  if (adapter === ADAPTER_IDS.UNIFI) {
    throw new ProfileError('UniFi is not implemented', 'ADAPTER_NOT_IMPLEMENTED');
  }
  const defaultId = DEFAULT_PROFILE_BY_ADAPTER[adapter];
  if (!defaultId) {
    throw new ProfileError(`Unknown adapter "${adapter}"`, 'ADAPTER_NOT_FOUND');
  }

  const id = vendorProfile || defaultId;
  const profile = BUILT_IN_PROFILES[id];
  if (!profile) {
    throw new ProfileError(`Unknown vendor profile "${id}"`, 'PROFILE_NOT_FOUND');
  }
  if (profile.adapterType !== adapter) {
    throw new ProfileError(
      `Vendor profile "${id}" belongs to adapter "${profile.adapterType}", not "${adapter}"`,
      'PROFILE_ADAPTER_MISMATCH'
    );
  }
  return profile;
}

/**
 * Apply an admin override over a built-in profile. The override is a partial capability set and an
 * optional per-flag verification map. Invalid overrides throw.
 *
 * @param {import('./definitions.js').CapabilityProfile} profile
 * @param {{ capabilities?: object, flagVerification?: object }|null|undefined} override
 */
export function applyProfileOverride(profile, override) {
  if (!override) return profile;
  const capabilities = buildCapabilitySet({ ...profile.capabilities, ...(override.capabilities ?? {}) });
  const flagVerification = { ...profile.flagVerification, ...(override.flagVerification ?? {}) };
  for (const [key, value] of Object.entries(flagVerification)) {
    if (!CAPABILITY_KEYS.includes(key) || key === 'verification') {
      throw new ProfileError(`Unknown capability "${key}" in flagVerification`);
    }
    const probe = validateCapabilitySet({ ...EMPTY_CAPABILITIES, verification: value });
    if (!probe.ok) throw new ProfileError(`Invalid verification "${value}" for ${key}`);
  }
  return { ...profile, capabilities, flagVerification };
}
