/**
 * Canonical domain types shared by every router adapter.
 *
 * SpaiHub owns the ledger. A Plan is stored as abstract limits and an adapter translates it into
 * router-specific actions. Adapters translate; they do not decide.
 */

/**
 * @typedef {Object} Plan
 * @property {number} minutes Paid time window in minutes (0 = none)
 * @property {number|null} bytes Total data allowance in bytes (null = unlimited)
 * @property {number} upKbps Upload ceiling in kilobits per second (0 = unlimited)
 * @property {number} downKbps Download ceiling in kilobits per second (0 = unlimited)
 * @property {number} [maxDevices] Simultaneous devices per credential
 */

/**
 * @typedef {Object} Limits
 * @property {number|null} sessionSeconds Remaining time for this session
 * @property {number|null} bytes Remaining bytes for this session
 * @property {number} upKbps
 * @property {number} downKbps
 * @property {number|null} [idleSeconds]
 * @property {number} [maxDevices] Simultaneous devices per credential
 * @property {number|null} [macCookieMinutes] MikroTik MAC cookie lifetime override
 * @property {'TIME_BASED'|'DATA_BASED'} [packageType] Package type, for adapters that record it
 */

/**
 * @typedef {Object} Session
 * @property {string} id SpaiHub session id (a paid transaction id today)
 * @property {string} nodeId Router/node id
 * @property {string} username Credential used to log in (phone or voucher code)
 * @property {string} [password] Credential secret (the PIN), only where an adapter needs it
 * @property {string|null} [mac] Session attribute only, never identity
 * @property {string|null} [ip]
 * @property {string|null} [routerSessionId] Id the router uses for this session
 * @property {Date} [startedAt]
 * @property {Date} [expiresAt]
 */

/**
 * @typedef {Object} UsageRecord
 * @property {string} eventId Idempotency key for ingestion
 * @property {string} nodeId
 * @property {string|null} sessionId
 * @property {string} username
 * @property {'start'|'interim'|'stop'|'snapshot'} kind
 * @property {bigint} inputOctets Client upload, as seen by the router
 * @property {bigint} outputOctets Client download, as seen by the router
 * @property {number} sessionSeconds
 * @property {Date} recordedAt
 * @property {'radius-acct'|'agent'|'router-api'} source
 */

/**
 * @typedef {Object} AdapterDescriptor
 * @property {string} id Adapter id, for example "mikrotik"
 * @property {string} displayName
 * @property {string[]} vendorProfiles Vendor profile ids this adapter supports
 * @property {boolean} [legacyScriptSetup] True when owner setup is the original script/CHR flow
 */

/**
 * @typedef {Object} AuthReply
 * @property {Array<{name: string, value: string|number}>} [attributes] RADIUS-style attributes
 * @property {string} [routerScript] Router-native instructions
 * @property {Record<string, unknown>} [params] Adapter-specific parameters (for example ndsctl args)
 */

/**
 * @typedef {Object} ConfigArtifacts
 * @property {Array<{id: string, title: string, kind: 'script'|'text'|'file', body: string}>} artifacts
 * @property {string[]} [scriptOrder]
 * @property {string[]} [checklist]
 */

/**
 * @typedef {{ ok: true, [key: string]: unknown }
 *   | { ok: false, code: 'unsupported'|'error', reason: string }} AdapterResult
 */

/** Result helpers so adapters never throw for "this router cannot do that". */
export const ok = (extra = {}) => ({ ok: true, ...extra });
export const unsupported = (reason) => ({ ok: false, code: 'unsupported', reason });
export const failed = (reason) => ({ ok: false, code: 'error', reason });

/** Known adapter ids. "unifi" is reserved and not implemented. */
export const ADAPTER_IDS = Object.freeze({
  MIKROTIK: 'mikrotik',
  RADIUS_GENERIC: 'radius-generic',
  OPENNDS: 'opennds',
  UNIFI: 'unifi',
});

export const RESERVED_ADAPTER_IDS = Object.freeze([ADAPTER_IDS.UNIFI]);

/**
 * Which per-node secrets each adapter needs. Declared here, next to the adapter ids, so the rest of
 * the platform never branches on a router brand: it reads the secret kinds.
 *   agent  = on-site agent token (stored hashed)
 *   radius = RADIUS shared secret (stored encrypted)
 */
export const ADAPTER_SECRET_KINDS = Object.freeze({
  [ADAPTER_IDS.MIKROTIK]: [],
  [ADAPTER_IDS.OPENNDS]: ['agent'],
  [ADAPTER_IDS.RADIUS_GENERIC]: ['radius'],
});
