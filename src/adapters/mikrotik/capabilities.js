import { buildCapabilitySet } from '../capabilities.js';

/**
 * What SpaiHub really does on MikroTik today (hotspot local users pushed as RouterOS scripts that
 * the router pulls), not what RouterOS could do.
 *
 * - timeLimit:        `limit-uptime` on the hotspot user.
 * - idleTimeout:      false. SpaiHub does not set an idle timeout.
 * - perUserSpeed:     hard. Hotspot profile `rate-limit`.
 * - dataCap:          router. `limit-bytes-total` on the hotspot user.
 * - forceDisconnect:  true, but pull-based (KICK_USER on the next 15s poll), not a RADIUS DM.
 * - liveLimitChange:  false. A new grant removes and recreates the user.
 * - antiTether:       none. Current scripts remove legacy anti-tether rules and never add them.
 *                     Anti-tether stays off on purpose (TTL=63 drops broke ordinary phones).
 * - interimAccounting: false. Byte display uses hotspot-active v2 polls on Transaction.usageBytesSeen (not RADIUS).
 */
export const MIKROTIK_CAPABILITIES = buildCapabilitySet({
  timeLimit: true,
  idleTimeout: false,
  perUserSpeed: 'hard',
  dataCap: 'router',
  forceDisconnect: true,
  liveLimitChange: false,
  antiTether: 'none',
  interimAccounting: false,
  verification: 'verified-docs',
});
