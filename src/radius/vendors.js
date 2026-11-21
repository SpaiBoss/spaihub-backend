/**
 * Vendor attribute builders for Access-Accept. Pure functions — no I/O.
 *
 * Speeds are kbps. Session-Timeout and Idle-Timeout are seconds.
 * Omada and all profiles that require it get Message-Authenticator from the encoder, not here.
 */

/** @typedef {{ sessionTimeout: number, idleTimeout?: number|null, upKbps?: number, downKbps?: number, interimInterval?: number|null }} AcceptLimits */

/**
 * @param {string} vendorProfile
 * @param {AcceptLimits} limits
 * @returns {Record<string, string|number|Array>}
 */
export function buildAcceptAttributes(vendorProfile, limits) {
  const profile = vendorProfile || 'radius-generic-basic';
  switch (profile) {
    case 'pfsense':
      return buildPfSense(limits);
    case 'opnsense':
      return buildOpnSense(limits);
    case 'omada':
      return buildOmada(limits);
    case 'radius-generic-basic':
    default:
      return buildGeneric(limits);
  }
}

/** pfSense: Session-Timeout + WISPr bandwidth (kbps). */
export function buildPfSense(limits) {
  const attrs = {
    'Session-Timeout': Math.max(1, Math.floor(limits.sessionTimeout || 0)),
  };
  if (limits.downKbps > 0) {
    attrs['WISPr-Bandwidth-Max-Down'] = Math.floor(limits.downKbps) * 1000; // bps
  }
  if (limits.upKbps > 0) {
    attrs['WISPr-Bandwidth-Max-Up'] = Math.floor(limits.upKbps) * 1000;
  }
  if (limits.interimInterval > 0) {
    attrs['Acct-Interim-Interval'] = Math.floor(limits.interimInterval);
  }
  return attrs;
}

/** OPNsense: Session-Timeout only until lab-proven otherwise. */
export function buildOpnSense(limits) {
  return {
    'Session-Timeout': Math.max(1, Math.floor(limits.sessionTimeout || 0)),
  };
}

/** Omada: Session-Timeout; Message-Authenticator is added by the encoder. */
export function buildOmada(limits) {
  const attrs = {
    'Session-Timeout': Math.max(1, Math.floor(limits.sessionTimeout || 0)),
  };
  if (limits.interimInterval > 0) {
    attrs['Acct-Interim-Interval'] = Math.floor(limits.interimInterval);
  }
  return attrs;
}

/** Generic NAS: Session-Timeout, Idle-Timeout, Acct-Interim-Interval. */
export function buildGeneric(limits) {
  const attrs = {
    'Session-Timeout': Math.max(1, Math.floor(limits.sessionTimeout || 0)),
  };
  if (limits.idleTimeout > 0) {
    attrs['Idle-Timeout'] = Math.floor(limits.idleTimeout);
  }
  if (limits.interimInterval > 0) {
    attrs['Acct-Interim-Interval'] = Math.floor(limits.interimInterval);
  }
  return attrs;
}

/** Default interim interval (seconds) when the profile supports accounting. */
export const DEFAULT_INTERIM_INTERVAL = 60;
