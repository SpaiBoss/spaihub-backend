/**
 * Capability model for router adapters.
 *
 * Every router/adapter profile declares what it can actually enforce. The rest of the platform
 * (package builder, enforcement, UI) reads these flags and never checks the router brand.
 *
 * Flags describe what SpaiHub really does for that profile today, not what the hardware could do.
 */

export const PER_USER_SPEED = Object.freeze({
  NONE: 'none',
  THRESHOLD: 'threshold', // moving-average limiting, bursts allowed
  HARD: 'hard', // fixed ceiling
});

export const DATA_CAP = Object.freeze({
  ROUTER: 'router', // router cuts the user at the cap
  ACCOUNTING_FALLBACK: 'accounting-fallback', // SpaiHub watches accounting, approximate
  NONE: 'none', // not offered
});

export const ANTI_TETHER = Object.freeze({
  TTL_MANGLE: 'ttl-mangle',
  NONE: 'none',
});

export const VERIFICATION = Object.freeze({
  VERIFIED_DOCS: 'verified-docs',
  REPORTED: 'reported',
  UNVERIFIED: 'unverified',
  LAB_TESTED: 'lab-tested',
});

export const BOOLEAN_FLAGS = Object.freeze([
  'timeLimit',
  'idleTimeout',
  'forceDisconnect',
  'liveLimitChange',
  'interimAccounting',
]);

export const ENUM_FLAGS = Object.freeze({
  perUserSpeed: Object.values(PER_USER_SPEED),
  dataCap: Object.values(DATA_CAP),
  antiTether: Object.values(ANTI_TETHER),
  verification: Object.values(VERIFICATION),
});

export const CAPABILITY_KEYS = Object.freeze([...BOOLEAN_FLAGS, ...Object.keys(ENUM_FLAGS)]);

/**
 * @typedef {Object} CapabilitySet
 * @property {boolean} timeLimit Session/time limit enforced by the router
 * @property {boolean} idleTimeout Idle timeout enforced by the router
 * @property {'none'|'threshold'|'hard'} perUserSpeed
 * @property {'router'|'accounting-fallback'|'none'} dataCap
 * @property {boolean} forceDisconnect Server can end a live session
 * @property {boolean} liveLimitChange Server can change limits mid-session
 * @property {'ttl-mangle'|'none'} antiTether
 * @property {boolean} interimAccounting Periodic usage updates available
 * @property {'verified-docs'|'reported'|'unverified'|'lab-tested'} verification
 */

/** Nothing enabled, nothing verified. Safe default for unknown profiles. */
export const EMPTY_CAPABILITIES = Object.freeze({
  timeLimit: false,
  idleTimeout: false,
  perUserSpeed: PER_USER_SPEED.NONE,
  dataCap: DATA_CAP.NONE,
  forceDisconnect: false,
  liveLimitChange: false,
  antiTether: ANTI_TETHER.NONE,
  interimAccounting: false,
  verification: VERIFICATION.UNVERIFIED,
});

/**
 * Validate a capability object. Unknown keys and bad values are reported, never silently fixed.
 * @param {unknown} value
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateCapabilitySet(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, errors: ['capabilities must be an object'] };
  }

  for (const key of Object.keys(value)) {
    if (!CAPABILITY_KEYS.includes(key)) errors.push(`unknown capability "${key}"`);
  }
  for (const key of BOOLEAN_FLAGS) {
    if (typeof value[key] !== 'boolean') errors.push(`${key} must be a boolean`);
  }
  for (const [key, allowed] of Object.entries(ENUM_FLAGS)) {
    if (!allowed.includes(value[key])) {
      errors.push(`${key} must be one of: ${allowed.join(', ')}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Merge a partial object over the empty set, then validate. Throws on invalid input.
 * @param {Partial<CapabilitySet>} partial
 * @returns {CapabilitySet}
 */
export function buildCapabilitySet(partial = {}) {
  const merged = { ...EMPTY_CAPABILITIES, ...partial };
  const { ok, errors } = validateCapabilitySet(merged);
  if (!ok) {
    throw new TypeError(`Invalid capability set: ${errors.join('; ')}`);
  }
  return Object.freeze(merged);
}
