import { RouterAdapter } from '../RouterAdapter.js';
import { ADAPTER_IDS, ok, failed, unsupported } from '../types.js';
import { OPENNDS_CAPABILITIES } from './capabilities.js';
import { requires } from '../guard.js';
import prisma from '../../utils/prisma.js';
import logger from '../../utils/logger.js';

/**
 * openNDS adapter.
 *
 * Authorize / revoke queue RouterCommand rows. The on-site agent polls them and runs
 * `ndsctl auth` / `ndsctl deauth`. FAS (external portal) lives in controllers/openNdsFasController.js.
 *
 * Command payload shapes (agent protocol):
 *   GRANT_ACCESS → { action: 'auth', clientIp, clientMac, sessionSeconds, uploadRateKbps, downloadRateKbps, sessionId }
 *   KICK_USER    → { action: 'deauth', clientIp?, clientMac?, username?, sessionId? }
 */
export class OpenNdsAdapter extends RouterAdapter {
  describe() {
    return {
      id: ADAPTER_IDS.OPENNDS,
      displayName: 'OpenWrt + openNDS',
      vendorProfiles: ['opennds'],
    };
  }

  capabilities(_profile) {
    return OPENNDS_CAPABILITIES;
  }

  /**
   * Params the agent (or FAS callback) can use to authorize a client.
   * @param {import('../types.js').Session} session
   * @param {import('../types.js').Limits} limits
   */
  buildAuthReply(session, limits) {
    return {
      params: {
        action: 'auth',
        sessionId: session.id,
        clientIp: session.ip || null,
        clientMac: session.mac || null,
        username: session.username,
        sessionSeconds: limits.sessionSeconds,
        bytes: limits.bytes,
        uploadRateKbps: limits.upKbps || 0,
        downloadRateKbps: limits.downKbps || 0,
      },
    };
  }

  async authorize(session, limits) {
    try {
      requires({ capabilities: this.capabilities() }, 'timeLimit');
      const reply = this.buildAuthReply(session, limits);
      await prisma.routerCommand.create({
        data: {
          routerId: session.nodeId,
          type: 'GRANT_ACCESS',
          payload: reply.params,
        },
      });
      return ok({ queued: true });
    } catch (err) {
      logger.warn({ err: err.message, nodeId: session.nodeId }, 'opennds authorize failed');
      return failed(err.message);
    }
  }

  async revoke(session) {
    if (!this.capabilities().forceDisconnect) {
      return unsupported('forceDisconnect is not supported by this adapter');
    }
    try {
      await prisma.routerCommand.create({
        data: {
          routerId: session.nodeId,
          type: 'KICK_USER',
          payload: {
            action: 'deauth',
            sessionId: session.id,
            clientIp: session.ip || null,
            clientMac: session.mac || null,
            username: session.username,
          },
        },
      });
      return ok({ queued: true });
    } catch (err) {
      return failed(err.message);
    }
  }

  async updateLimits(_session, _limits) {
    return unsupported('liveLimitChange is not supported by openNDS');
  }

  /**
   * Agent usage report → canonical UsageRecord fields (caller persists).
   * @param {{ eventId: string, nodeId: string, sessionId?: string|null, username: string, kind: string, inputOctets?: number|string, outputOctets?: number|string, sessionSeconds?: number, recordedAt?: string|Date }} raw
   */
  normalizeUsage(raw) {
    return {
      eventId: String(raw.eventId),
      nodeId: String(raw.nodeId),
      sessionId: raw.sessionId ?? null,
      username: String(raw.username),
      kind: raw.kind || 'interim',
      inputOctets: BigInt(raw.inputOctets ?? 0),
      outputOctets: BigInt(raw.outputOctets ?? 0),
      sessionSeconds: Number(raw.sessionSeconds ?? 0),
      recordedAt: raw.recordedAt ? new Date(raw.recordedAt) : new Date(),
      source: 'agent',
    };
  }

  /**
   * Owner-facing setup guide. Secrets (agent token) are passed once by the controller.
   * Prefer `steps` + copyable `fields` in the UI; `artifacts` stay for one-tap copy-all.
   */
  provisionNodeConfig(node) {
    const token = node.secrets?.agentToken || '<agent-token-shown-once-at-create>';
    const apiBase = (process.env.API_BASE_URL || 'https://api.example.com').replace(/\/$/, '');
    const apiHost = apiBase.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const routerId = node.id || '<router-id>';

    const install = [
      '# Run on the OpenWrt router (needs openNDS + curl).',
      '# Copy the agents/opennds/ folder onto the router first, then:',
      `SPAIHUB_API="${apiBase}" \\`,
      `SPAIHUB_AGENT_TOKEN="${token}" \\`,
      'sh install.sh',
    ].join('\n');

    const fasHint = [
      '# Paste into /etc/config/opennds (then restart openNDS)',
      `option faspath '${apiBase}/api/opennds/fas'`,
      'option fasport 443',
      `option fasremotefqdn '${apiHost}'`,
      'option fas_secure_enabled 1',
      `option gatewayname '${routerId}'`,
    ].join('\n');

    return {
      helpSlug: 'setup-opennds',
      intro:
        'Connect this OpenWrt hotspot to SpaiHub in four short steps. '
        + 'You (or a helper) need SSH access to the router once. After that, guests pay on SpaiHub and go online automatically.',
      needHelpWith: [
        'An OpenWrt router with openNDS installed',
        'About 15 minutes and a computer that can SSH to the router',
        'The agent token SpaiHub showed you once (Copy it now if you still see it)',
      ],
      steps: [
        {
          id: 'save-token',
          title: '1. Save your agent token',
          body:
            'SpaiHub shows this password only once. Tap Copy, paste it into a notes app on your phone, then continue. '
            + 'If you already closed the dialog, use Rotate agent token on the router row.',
          fields: [
            { label: 'Agent token', value: token, secret: true },
          ],
        },
        {
          id: 'install-agent',
          title: '2. Install the SpaiHub helper on the router',
          body:
            'On a computer, copy the SpaiHub agents/opennds folder onto the router. '
            + 'Open an SSH window to the router, go into that folder, and paste the install command below (it already includes your API address and token).',
          fields: [
            { label: 'Install command', value: install, multiline: true },
          ],
        },
        {
          id: 'point-fas',
          title: '3. Point the guest login page at SpaiHub',
          body:
            'Edit the openNDS config on the router and paste these lines. '
            + 'The gateway name must match your SpaiHub router id exactly — guests land on the wrong portal if it differs. Then restart openNDS.',
          fields: [
            { label: 'SpaiHub router id (gateway name)', value: routerId },
            { label: 'FAS settings to paste', value: fasHint, multiline: true },
          ],
        },
        {
          id: 'confirm-online',
          title: '4. Confirm Online, then sell a test package',
          body:
            'Wait about one minute. On Locations, this router should say Online. '
            + 'Open Preview portal, buy a small time package on a phone, and confirm Wi‑Fi works. Kick should disconnect that phone.',
        },
      ],
      artifacts: [
        { id: 'install', title: 'Install agent', kind: 'script', body: install },
        { id: 'fas', title: 'openNDS FAS settings', kind: 'text', body: fasHint },
      ],
      checklist: [
        'Copied and stored the agent token somewhere safe',
        'Ran install.sh on the OpenWrt router',
        'Pasted FAS settings and set gateway name to the SpaiHub router id',
        'Router row shows Online',
        'Test purchase works on Preview portal',
      ],
      scriptOrder: ['install', 'fas'],
    };
  }
}
