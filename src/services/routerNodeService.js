import prisma from '../utils/prisma.js';
import { adapterRegistry } from '../adapters/defaultRegistry.js';
import { isRouterAgnosticEnabled } from '../adapters/featureFlag.js';
import { ADAPTER_IDS } from '../adapters/types.js';
import { MIKROTIK_CAPABILITIES } from '../adapters/mikrotik/capabilities.js';
import { validateCapabilitySet, CAPABILITY_KEYS } from '../adapters/capabilities.js';
import {
  DEFAULT_PROFILE_BY_ADAPTER,
  ProfileError,
  buildCapabilityCard,
  resolveProfile,
} from '../adapters/profiles/index.js';
import { getEffectiveProfile, listEffectiveProfiles } from './capabilityProfileService.js';
import {
  generateSecretsForAdapter,
  rotateSecretForAdapter,
} from './nodeSecrets.js';

export class NodeError extends Error {
  constructor(message, code = 'NODE_INVALID', statusCode = 400) {
    super(message);
    this.name = 'NodeError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const IP_LIKE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$|^[a-fA-F0-9:.]+(\/\d{1,3})?$/;

/** Optional NAS public IP / WireGuard fields for RADIUS nodes (owner create or edit). */
export function parseRadiusConnectivityFields(body = {}) {
  const data = {};
  for (const key of ['radiusClientIp', 'wireguardTunnelIp', 'wireguardPublicKey']) {
    if (body[key] === undefined) continue;
    const raw = body[key];
    if (raw === null || raw === '') {
      data[key] = null;
      continue;
    }
    const val = String(raw).trim();
    if (!val) {
      data[key] = null;
      continue;
    }
    if (key === 'wireguardPublicKey') {
      if (val.length < 32 || val.length > 88) {
        throw new NodeError('Invalid WireGuard public key', 'INVALID_WIREGUARD_KEY');
      }
      data[key] = val;
    } else if (!IP_LIKE.test(val)) {
      throw new NodeError(`Invalid ${key}`, 'INVALID_IP');
    } else {
      data[key] = val;
    }
  }
  return data;
}

const ADAPTER_LABELS = Object.freeze({
  [ADAPTER_IDS.MIKROTIK]: 'MikroTik',
  [ADAPTER_IDS.OPENNDS]: 'OpenWrt + openNDS',
  [ADAPTER_IDS.RADIUS_GENERIC]: 'RADIUS (pfSense, OPNsense, Omada, other)',
});

function adapterOptionsEnabled() {
  return isRouterAgnosticEnabled();
}

/** Adapter ids an owner may pick for a new node right now. MikroTik only while the flag is off. */
export function selectableAdapterIds() {
  if (!adapterOptionsEnabled()) return [ADAPTER_IDS.MIKROTIK];
  return adapterRegistry.listAvailable();
}

/** Data for the "add router" picker: adapters, their profiles, and capability cards. */
export async function describeAdapterOptions() {
  const enabled = adapterOptionsEnabled();
  const selectable = new Set(selectableAdapterIds());
  const profiles = await listEffectiveProfiles();

  const adapters = Object.values(ADAPTER_IDS)
    .filter((id) => DEFAULT_PROFILE_BY_ADAPTER[id])
    .map((id) => ({
      id,
      displayName: ADAPTER_LABELS[id] ?? id,
      available: selectable.has(id),
      implemented: adapterRegistry.isAvailable(id),
      defaultProfile: DEFAULT_PROFILE_BY_ADAPTER[id],
      profiles: profiles
        .filter((p) => p.adapterType === id)
        .map((p) => ({
          id: p.id,
          displayName: p.displayName,
          tier: p.tier,
          notes: p.notes,
          card: buildCapabilityCard({
            capabilities: p.capabilities,
            flagVerification: p.flagVerification ?? {},
            futureCapabilities: p.futureCapabilities ?? {},
            presentationHints: p.presentationHints ?? {},
          }),
        })),
    }));

  return { enabled, adapters };
}

/**
 * Validate the adapter choice for a new node and produce the extra columns plus secrets.
 *
 * MikroTik (or no choice) returns no extra data at all, so the node is created exactly as before.
 *
 * @param {{ adapterType?: string|null, vendorProfile?: string|null }} input
 * @returns {Promise<{ data: object, secrets: object, profile: object|null }>}
 */
export async function buildNodeCreateData({ adapterType, vendorProfile } = {}) {
  const requested = adapterType || ADAPTER_IDS.MIKROTIK;

  if (requested === ADAPTER_IDS.MIKROTIK) {
    if (vendorProfile && vendorProfile !== ADAPTER_IDS.MIKROTIK) {
      throw new NodeError('MikroTik nodes do not use a vendor profile', 'PROFILE_ADAPTER_MISMATCH');
    }
    return { data: {}, secrets: {}, profile: null };
  }

  if (!adapterOptionsEnabled()) {
    throw new NodeError('This router type is not available yet', 'ROUTER_AGNOSTIC_DISABLED');
  }

  let base;
  try {
    base = resolveProfile({ adapterType: requested, vendorProfile });
  } catch (err) {
    if (err instanceof ProfileError) throw new NodeError(err.message, err.code);
    throw err;
  }
  if (!adapterRegistry.isAvailable(requested)) {
    throw new NodeError(`Router type "${requested}" is not implemented yet`, 'ADAPTER_NOT_IMPLEMENTED');
  }

  const profile = (await getEffectiveProfile(base.id)) ?? base;
  const { data: secretData, secrets } = generateSecretsForAdapter(requested);

  return {
    data: {
      adapterType: requested,
      vendorProfile: base.id,
      capabilities: profile.capabilities,
      capabilitiesVerifiedAt: profile.capabilities.verification === 'lab-tested' ? new Date() : null,
      ...secretData,
    },
    secrets,
    profile,
  };
}

/**
 * Effective capability data for a node row. Existing MikroTik nodes resolve to the MikroTik
 * profile even if their stored JSON is missing.
 */
export async function nodeCapabilityView(router) {
  const adapterType = router.adapterType || ADAPTER_IDS.MIKROTIK;
  const profileId = router.vendorProfile || DEFAULT_PROFILE_BY_ADAPTER[adapterType];
  const profile = profileId ? await getEffectiveProfile(profileId) : null;
  const capabilities = router.capabilities ?? profile?.capabilities ?? MIKROTIK_CAPABILITIES;
  const flagVerification = profile?.flagVerification ?? {};
  const futureCapabilities = profile?.futureCapabilities ?? {};
  return {
    adapterType,
    vendorProfile: profileId ?? null,
    capabilities,
    flagVerification,
    card: buildCapabilityCard({
      capabilities,
      flagVerification,
      futureCapabilities,
      presentationHints: profile?.presentationHints ?? {},
    }),
  };
}

/** True when the node's owner setup is the original script flow (Script 1/2, CHR wizard). */
export function usesLegacyScriptSetup(router) {
  return adapterRegistry.forNode(router).describe().legacyScriptSetup === true;
}

/** 'legacy-script' (Script 1/2, CHR wizard) or 'guide' (adapter-provided setup guide). */
function setupKindFor(router) {
  try {
    return usesLegacyScriptSetup(router) ? 'legacy-script' : 'guide';
  } catch {
    // Adapter not registered in this process. Show the guide path rather than failing the list.
    return 'guide';
  }
}

/** Strip secret columns and add the flags the UI needs. Never returns secret values. */
export async function sanitizeRouter(router) {
  const { radiusSecretRef, agentTokenRef, ...rest } = router;
  const view = await nodeCapabilityView(router);
  return {
    ...rest,
    adapterType: view.adapterType,
    vendorProfile: view.vendorProfile,
    capabilities: view.capabilities,
    capabilityCard: view.card,
    setupKind: setupKindFor(router),
    hasRadiusSecret: Boolean(radiusSecretRef),
    hasAgentToken: Boolean(agentTokenRef),
  };
}

/** Rotate a node secret. The new value is returned once and the old value stops working. */
export async function rotateNodeSecret(router, kind) {
  if (!adapterOptionsEnabled()) {
    throw new NodeError('This router type is not available yet', 'ROUTER_AGNOSTIC_DISABLED');
  }
  const rotated = rotateSecretForAdapter(router.adapterType || ADAPTER_IDS.MIKROTIK, kind);
  if (!rotated) {
    throw new NodeError('This router does not use that secret', 'SECRET_NOT_APPLICABLE');
  }
  await prisma.router.update({ where: { id: router.id }, data: rotated.data });
  return rotated.secrets;
}

/**
 * Admin-only: correct one node's capabilities. Recorded in the audit table with who and when, and
 * the node is protected from later profile updates.
 *
 * @param {{ id: string, email?: string|null }} admin
 * @param {string} routerId
 * @param {{ capabilities: object, note?: string|null }} patch
 */
export async function overrideNodeCapabilities(admin, routerId, patch) {
  const input = patch?.capabilities;
  if (!input || typeof input !== 'object' || !Object.keys(input).length) {
    throw new NodeError('capabilities are required');
  }
  for (const key of Object.keys(input)) {
    if (!CAPABILITY_KEYS.includes(key)) throw new NodeError(`Unknown capability "${key}"`);
  }

  return prisma.$transaction(async (tx) => {
    const router = await tx.router.findUnique({ where: { id: routerId } });
    if (!router) throw new NodeError('Router not found', 'NODE_NOT_FOUND', 404);

    const before = router.capabilities ?? MIKROTIK_CAPABILITIES;
    const after = { ...before, ...input };
    const check = validateCapabilitySet(after);
    if (!check.ok) throw new NodeError(check.errors.join('; '));

    const now = new Date();
    const updated = await tx.router.update({
      where: { id: routerId },
      data: {
        capabilities: after,
        capabilitiesOverriddenAt: now,
        capabilitiesVerifiedAt: after.verification === 'lab-tested' ? now : router.capabilitiesVerifiedAt,
      },
    });
    await tx.capabilityAudit.create({
      data: {
        scope: 'node',
        targetId: routerId,
        before,
        after,
        note: patch.note ?? null,
        adminId: admin.id,
        adminEmail: admin.email ?? null,
      },
    });
    return sanitizeRouter(updated);
  });
}