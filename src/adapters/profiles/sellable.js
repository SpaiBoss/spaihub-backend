import { BOOLEAN_FLAGS, VERIFICATION } from '../capabilities.js';

/**
 * Selling rule: a capability whose verification is `unverified` is never treated as available for
 * package selling, even when the flag is on. Only a lab run (or a vendor-doc confirmation recorded
 * by an admin) lifts it.
 */

/** Capabilities that gate what an operator may sell. */
export const SELLING_CAPABILITIES = Object.freeze(['timeLimit', 'dataCap', 'perUserSpeed', 'antiTether']);

/** True when the flag is on (boolean true, or an enum other than 'none'). */
export function isFlagEnabled(capabilities, key) {
  if (!capabilities) return false;
  const value = capabilities[key];
  if (BOOLEAN_FLAGS.includes(key)) return value === true;
  if (key === 'verification') return false;
  return value != null && value !== 'none';
}

/** Verification for one flag: the per-flag override if present, else the profile-level value. */
export function effectiveVerification(capabilities, flagVerification, key) {
  return flagVerification?.[key] ?? capabilities?.verification ?? VERIFICATION.UNVERIFIED;
}

/**
 * @param {import('../capabilities.js').CapabilitySet} capabilities
 * @param {Partial<Record<string, string>>|null|undefined} flagVerification
 * @param {string} key
 */
export function isCapabilitySellable(capabilities, flagVerification, key) {
  if (!isFlagEnabled(capabilities, key)) return false;
  return effectiveVerification(capabilities, flagVerification, key) !== VERIFICATION.UNVERIFIED;
}

/**
 * The capability set as the selling layer sees it: unverified flags are forced off.
 * Non-selling flags (forceDisconnect, interimAccounting, ...) are returned unchanged.
 */
export function sellableCapabilities(capabilities, flagVerification) {
  const out = { ...capabilities };
  for (const key of SELLING_CAPABILITIES) {
    if (isFlagEnabled(capabilities, key) && !isCapabilitySellable(capabilities, flagVerification, key)) {
      out[key] = key === 'timeLimit' ? false : 'none';
    }
  }
  return out;
}
