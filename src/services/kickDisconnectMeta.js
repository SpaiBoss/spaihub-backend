import { getEffectiveProfile } from './capabilityProfileService.js';
import { ADAPTER_IDS } from '../adapters/types.js';

/**
 * Owner-facing summary after Kick (no secrets).
 * @param {{ adapterType?: string|null, vendorProfile?: string|null }|null} router
 * @param {object|null|undefined} kickResult return from routerAccess.kickUser
 */
export async function buildKickDisconnectMeta(router, kickResult) {
  const adapterType = router?.adapterType || ADAPTER_IDS.MIKROTIK;
  let approximate = false;
  if (router?.vendorProfile) {
    const profile = await getEffectiveProfile(router.vendorProfile);
    approximate = profile?.presentationHints?.forceDisconnect === 'approximate';
  }

  if (!kickResult) {
    return { adapterType, skipped: true, via: 'none', approximate };
  }

  if (kickResult.skipped) {
    return {
      adapterType,
      skipped: true,
      via: kickResult.code || 'unsupported',
      approximate,
    };
  }

  return {
    adapterType,
    skipped: false,
    via: kickResult.via || (adapterType === ADAPTER_IDS.MIKROTIK ? 'router-command' : 'adapter'),
    coaAck: kickResult.coaAck === true,
    approximate,
    ...(kickResult.coaReason || kickResult.reason
      ? { coaReason: kickResult.coaReason || kickResult.reason }
      : {}),
  };
}