/**
 * Core entry point for granting and revoking access on a router.
 *
 * Core code (payments, vouchers, session lifecycle, health job) calls these functions. They resolve
 * the node's adapter through the registry and delegate. Nodes without an adapter type use
 * `mikrotik`, which wraps the existing pull/script path, so output is unchanged.
 *
 * The argument shapes match `services/mikrotik.js`, which still works and is kept for
 * compatibility.
 */
import prisma from '../utils/prisma.js';
import { getAdapter } from '../adapters/defaultRegistry.js';
import { ADAPTER_IDS } from '../adapters/types.js';
import * as legacyMikrotik from './mikrotik.js';

const MB = 1024 * 1024;
const KBPS_PER_MB_PER_SEC = 8000;

function assertOk(result) {
  if (!result.ok) {
    const err = new Error(result.reason || 'Router adapter call failed');
    err.code = result.code;
    throw err;
  }
}

async function resolveAdapterType(routerId, explicit) {
  if (explicit) return explicit;
  const router = await prisma.router.findUnique({
    where: { id: routerId },
    select: { adapterType: true },
  });
  return router?.adapterType || ADAPTER_IDS.MIKROTIK;
}

/**
 * Queue access for a paid or voucher session.
 * Same arguments as `mikrotik.grantAccess`, plus optional `adapterType` and `sessionId`.
 */
export async function grantAccess({
  adapterType,
  sessionId = null,
  routerId,
  username,
  password,
  sessionMinutes,
  packageType = 'TIME_BASED',
  dataCapMb,
  uploadSpeedMbPerSec = 1,
  downloadSpeedMbPerSec = null,
  sharedUsers = 1,
  macCookieMinutes = null,
  macAddress = null,
  clientIp = null,
}) {
  const type = await resolveAdapterType(routerId, adapterType);
  const session = {
    id: sessionId || `${routerId}:${username}`,
    nodeId: routerId,
    username,
    password,
    mac: macAddress,
    ip: clientIp,
  };
  const limits = {
    sessionSeconds: sessionMinutes != null ? sessionMinutes * 60 : null,
    bytes: dataCapMb ? dataCapMb * MB : null,
    upKbps: uploadSpeedMbPerSec * KBPS_PER_MB_PER_SEC,
    downKbps: downloadSpeedMbPerSec ? downloadSpeedMbPerSec * KBPS_PER_MB_PER_SEC : 0,
    maxDevices: sharedUsers,
    macCookieMinutes,
    packageType,
  };
  assertOk(await getAdapter(type).authorize(session, limits));
}

/** Queue a disconnect. Same arguments as `mikrotik.kickUser`, plus optional `adapterType`. */
export async function kickUser({
  adapterType,
  sessionId = null,
  routerId,
  username,
  macAddress = null,
  clientIp = null,
  keepUser = false,
}) {
  const type = await resolveAdapterType(routerId, adapterType);
  const session = {
    id: sessionId || `${routerId}:${username}`,
    nodeId: routerId,
    username,
    mac: macAddress,
    ip: clientIp,
    ...(keepUser ? { keepUser: true } : {}),
  };
  const result = await getAdapter(type).revoke(session);
  // RADIUS (and similar) cannot force-disconnect until CoA/WireGuard. Ending the SpaiHub
  // session in the DB still succeeds; the NAS cuts at Session-Timeout / next auth refuse.
  if (!result.ok && result.code === 'unsupported') {
    return { skipped: true, code: 'unsupported', reason: result.reason };
  }
  assertOk(result);
  return result;
}

/**
 * Rebind a single-device user to a new MAC. This is a MikroTik hotspot concept; other adapters
 * key sessions to credentials and ignore it.
 * @deprecated Kept for the MikroTik path. Same arguments as `mikrotik.rebindMac`.
 */
export async function rebindMac(input) {
  return legacyMikrotik.rebindMac(input);
}

/**
 * Queue the access-policy update for every active router at a location.
 * @deprecated Kept for the MikroTik path. Same arguments as `mikrotik.queueAccessPolicyUpdate`.
 */
export async function queueAccessPolicyUpdate(locationId, location) {
  return legacyMikrotik.queueAccessPolicyUpdate(locationId, location);
}
