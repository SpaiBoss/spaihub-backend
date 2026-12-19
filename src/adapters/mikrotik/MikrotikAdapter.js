import { RouterAdapter } from '../RouterAdapter.js';
import { ADAPTER_IDS, ok, failed, unsupported } from '../types.js';
import { MIKROTIK_CAPABILITIES } from './capabilities.js';
import * as legacy from '../../services/mikrotik.js';
import { commandToRouterOs, buildRouterSetup } from '../../services/mikrotikScripts.js';
import { resolveMacCookieMinutes } from '../../utils/packageAccess.js';

const KBPS_PER_MB_PER_SEC = 8000;

/**
 * Convert canonical limits back into the arguments the existing MikroTik code expects.
 * Exact for the integer values the core produces today:
 *   minutes <-> seconds, MB <-> bytes, MB/s <-> kbps (1 MB/s = 8000 kbps).
 *
 * @param {import('../types.js').Session & { password?: string }} session
 * @param {import('../types.js').Limits} limits
 */
export function toLegacyGrantInput(session, limits) {
  const sessionMinutes =
    limits.sessionSeconds != null ? Math.ceil(limits.sessionSeconds / 60) : undefined;
  const dataCapMb =
    limits.bytes != null && limits.bytes > 0 ? limits.bytes / (1024 * 1024) : null;

  return {
    routerId: session.nodeId,
    username: session.username,
    password: session.password,
    sessionMinutes,
    packageType: limits.packageType ?? 'TIME_BASED',
    dataCapMb,
    uploadSpeedMbPerSec: limits.upKbps > 0 ? limits.upKbps / KBPS_PER_MB_PER_SEC : 1,
    downloadSpeedMbPerSec: limits.downKbps > 0 ? limits.downKbps / KBPS_PER_MB_PER_SEC : null,
    sharedUsers: limits.maxDevices ?? 1,
    macCookieMinutes: limits.macCookieMinutes ?? null,
    macAddress: session.mac ?? null,
  };
}

/**
 * MikroTik adapter. Wraps the existing pull/script path:
 * `services/mikrotik.js` (queues RouterCommand rows) and `services/mikrotikScripts.js`
 * (turns them into RouterOS). It delegates and does not change what is generated.
 */
export class MikrotikAdapter extends RouterAdapter {
  describe() {
    return {
      id: ADAPTER_IDS.MIKROTIK,
      displayName: 'MikroTik (RouterOS / CHR)',
      vendorProfiles: ['mikrotik'],
      // The owner setup flow (Script 1/2, CHR wizard) still lives in the router controller.
      legacyScriptSetup: true,
    };
  }

  capabilities(_profile) {
    return MIKROTIK_CAPABILITIES;
  }

  /**
   * RouterOS text for a grant. Same text the commands endpoint serves to the router.
   * @param {import('../types.js').Session & { password?: string }} session
   * @param {import('../types.js').Limits} limits
   */
  buildAuthReply(session, limits) {
    const input = toLegacyGrantInput(session, limits);
    const cookieMinutes = resolveMacCookieMinutes(
      input.macCookieMinutes != null ? input.macCookieMinutes : input.sessionMinutes
    );
    return {
      routerScript: commandToRouterOs({
        id: session.id,
        type: 'GRANT_ACCESS',
        payload: {
          username: input.username,
          password: input.password,
          sessionMinutes: input.sessionMinutes,
          packageType: input.packageType,
          dataCapMb: input.dataCapMb ?? null,
          uploadSpeedMbPerSec: input.uploadSpeedMbPerSec,
          downloadSpeedMbPerSec: input.downloadSpeedMbPerSec,
          sharedUsers: input.sharedUsers,
          macCookieMinutes: cookieMinutes,
          macAddress: input.macAddress || null,
        },
      }),
    };
  }

  /** Queues a GRANT_ACCESS command. The router imports it on its next poll. */
  async authorize(session, limits) {
    try {
      await legacy.grantAccess(toLegacyGrantInput(session, limits));
      return ok({ queued: true });
    } catch (err) {
      return failed(err.message);
    }
  }

  /** Queues a KICK_USER command (pull-based, up to ~15s). */
  async revoke(session) {
    try {
      await legacy.kickUser({
        routerId: session.nodeId,
        username: session.username,
        macAddress: session.mac ?? null,
        keepUser: Boolean(session.keepUser),
      });
      return ok({ queued: true });
    } catch (err) {
      return failed(err.message);
    }
  }

  async updateLimits() {
    return unsupported('MikroTik nodes cannot change limits mid-session; grant a new session instead');
  }

  /**
   * MikroTik nodes only report who is online (username + mac), with no byte counters.
   * @param {{ nodeId: string, username: string, mac?: string|null, at?: Date }} rawEvent
   */
  normalizeUsage(rawEvent) {
    const at = rawEvent.at ?? new Date();
    return {
      eventId: `${rawEvent.nodeId}:${rawEvent.username}:${at.getTime()}`,
      nodeId: rawEvent.nodeId,
      sessionId: null,
      username: rawEvent.username,
      kind: 'snapshot',
      inputOctets: 0n,
      outputOctets: 0n,
      sessionSeconds: 0,
      recordedAt: at,
      source: 'router-api',
    };
  }

  /**
   * Setup scripts for a node. Reuses the existing generators.
   * @param {{ routerToken: string, deploymentType?: string, chrConfig?: object|null, location?: object }} node
   */
  provisionNodeConfig(node) {
    const setup = buildRouterSetup(node.routerToken, node.location ?? {}, {
      deploymentType: node.deploymentType ?? 'PHYSICAL',
      chrConfig: node.chrConfig ?? null,
      physicalSetupMode: node.physicalSetupMode,
      lanInterface: node.lanInterface,
      wanInterface: node.wanInterface,
    });
    if (setup.error) {
      return { artifacts: [], checklist: [], error: setup.error };
    }

    const byId = {
      chrBootstrap: ['CHR bootstrap', setup.chrBootstrapScript],
      hotspot: ['SpaiHub hotspot', setup.hotspotSetupScript],
      connection: ['Connect to SpaiHub', setup.connectionScript],
    };
    const artifacts = setup.scriptOrder.map((id) => ({
      id,
      title: byId[id][0],
      kind: 'script',
      body: byId[id][1],
    }));

    return {
      artifacts,
      scriptOrder: setup.scriptOrder,
      checklist: [
        'Paste the scripts in the listed order.',
        'Wait for the router to show ONLINE (heartbeat within 2 minutes).',
        'Open Preview portal and run a small MoMo test.',
      ],
    };
  }
}
