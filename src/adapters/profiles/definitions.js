import { buildCapabilitySet, VERIFICATION } from '../capabilities.js';
import { ADAPTER_IDS } from '../types.js';
import { MIKROTIK_CAPABILITIES } from '../mikrotik/capabilities.js';

/**
 * Built-in capability profiles: the single source of truth for what each adapter/vendor profile can
 * enforce before any admin correction. Lab results correct these at runtime through overrides in
 * the database (see services/capabilityProfileService.js), without a deploy.
 *
 * `capabilities`     what SpaiHub can rely on today.
 * `flagVerification` per-flag verification where it differs from the profile-level `verification`.
 * `futureCapabilities` documented intent that is NOT active yet (for example disconnect through a
 *                    tunnel that does not exist). These never feed selling or enforcement.
 * `tier`             router selection guide: full | time-only | experimental.
 */

/** @typedef {'full'|'time-only'|'experimental'} ProfileTier */

/**
 * @typedef {Object} CapabilityProfile
 * @property {string} id
 * @property {string} adapterType
 * @property {string} displayName
 * @property {ProfileTier} tier
 * @property {import('../capabilities.js').CapabilitySet} capabilities
 * @property {Partial<Record<string, string>>} flagVerification
 * @property {Partial<import('../capabilities.js').CapabilitySet>} futureCapabilities
 * @property {string[]} notes
 */

/** @type {Record<string, CapabilityProfile>} */
export const BUILT_IN_PROFILES = Object.freeze({
  mikrotik: {
    id: 'mikrotik',
    adapterType: ADAPTER_IDS.MIKROTIK,
    displayName: 'MikroTik (RouterOS / CHR)',
    tier: 'full',
    capabilities: MIKROTIK_CAPABILITIES,
    flagVerification: {},
    futureCapabilities: {},
    notes: [
      'Hotspot local users pushed as RouterOS scripts that the router pulls.',
      'Anti-tether stays off: TTL rules broke ordinary phones and current scripts remove them.',
    ],
  },

  opennds: {
    id: 'opennds',
    adapterType: ADAPTER_IDS.OPENNDS,
    displayName: 'OpenWrt + openNDS',
    tier: 'full',
    capabilities: buildCapabilitySet({
      timeLimit: true,
      idleTimeout: true,
      // openNDS rates are moving-average thresholds. With SQM an operator can mark `hard` for a node.
      perUserSpeed: 'threshold',
      dataCap: 'router',
      forceDisconnect: true,
      liveLimitChange: false,
      antiTether: 'none', // TTL mangling should work on OpenWrt but is untested
      interimAccounting: true, // through agent reports
      verification: VERIFICATION.VERIFIED_DOCS,
    }),
    flagVerification: {},
    futureCapabilities: {},
    notes: [
      'Speed is a soft limit (threshold) unless SQM is configured on the router.',
      'antiTether is untested on OpenWrt, so it is none until a lab run proves it.',
    ],
  },

  pfsense: {
    id: 'pfsense',
    adapterType: ADAPTER_IDS.RADIUS_GENERIC,
    displayName: 'pfSense captive portal',
    tier: 'time-only',
    capabilities: buildCapabilitySet({
      timeLimit: true,
      perUserSpeed: 'hard', // via WISPr attributes, reported but not lab-tested
      dataCap: 'accounting-fallback',
      forceDisconnect: true,
      interimAccounting: true,
      verification: VERIFICATION.REPORTED,
    }),
    flagVerification: {},
    presentationHints: { forceDisconnect: 'approximate' },
    futureCapabilities: {},
    notes: [
      'Kick ends the SpaiHub session and sends Disconnect best-effort; captive Wi‑Fi may linger until the session times out.',
    ],
  },

  opnsense: {
    id: 'opnsense',
    adapterType: ADAPTER_IDS.RADIUS_GENERIC,
    displayName: 'OPNsense captive portal',
    tier: 'experimental',
    capabilities: buildCapabilitySet({
      timeLimit: true,
      interimAccounting: true,
      verification: VERIFICATION.UNVERIFIED,
    }),
    // Session limits from the RADIUS reply are confirmed by the vendor docs. Everything else is not.
    flagVerification: { timeLimit: VERIFICATION.REPORTED, interimAccounting: VERIFICATION.REPORTED },
    futureCapabilities: {},
    notes: [
      'Per-user speed, data caps and disconnect are not confirmed. They stay off until lab-tested.',
    ],
  },

  omada: {
    id: 'omada',
    adapterType: ADAPTER_IDS.RADIUS_GENERIC,
    displayName: 'TP-Link Omada (external RADIUS portal)',
    tier: 'time-only',
    capabilities: buildCapabilitySet({
      timeLimit: true,
      forceDisconnect: true,
      interimAccounting: true,
      verification: VERIFICATION.REPORTED,
    }),
    flagVerification: {},
    futureCapabilities: {},
    notes: [
      'Responses to Omada must include a valid Message-Authenticator.',
      'Kick uses RADIUS Disconnect when NAS public IP or WireGuard tunnel IP is configured.',
      'Per-user speed and data limits are firmware-dependent and unverified.',
    ],
  },

  'radius-generic-basic': {
    id: 'radius-generic-basic',
    adapterType: ADAPTER_IDS.RADIUS_GENERIC,
    displayName: 'Generic RADIUS NAS',
    tier: 'experimental',
    capabilities: buildCapabilitySet({
      timeLimit: true,
      idleTimeout: true,
      forceDisconnect: true,
      interimAccounting: true,
      verification: VERIFICATION.UNVERIFIED,
    }),
    flagVerification: { timeLimit: VERIFICATION.REPORTED },
    futureCapabilities: {},
    notes: ['Session-Timeout, Idle-Timeout, CoA Kick when the NAS supports Disconnect.'],
  },
});

/** Vendor profile used when a node does not name one. */
export const DEFAULT_PROFILE_BY_ADAPTER = Object.freeze({
  [ADAPTER_IDS.MIKROTIK]: 'mikrotik',
  [ADAPTER_IDS.OPENNDS]: 'opennds',
  [ADAPTER_IDS.RADIUS_GENERIC]: 'radius-generic-basic',
});
