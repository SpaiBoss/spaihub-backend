import { RouterAdapter } from '../RouterAdapter.js';
import { ADAPTER_IDS, ok, unsupported, failed } from '../types.js';
import { getProfile } from '../profiles/index.js';
import { buildAcceptAttributes, DEFAULT_INTERIM_INTERVAL } from '../../radius/vendors.js';
import { FALLBACK_SLICE_SECONDS } from '../../services/entitlementService.js';
import { sendDisconnect } from '../../radius/coaClient.js';
import prisma from '../../utils/prisma.js';
import logger from '../../utils/logger.js';

/**
 * RADIUS-generic adapter (pfSense, OPNsense, Omada, basic NAS).
 *
 * Access is granted on Access-Request. Revoke sends Disconnect/CoA when NAS IP or WG tunnel IP is set.
 */
export class RadiusGenericAdapter extends RouterAdapter {
  describe() {
    return {
      id: ADAPTER_IDS.RADIUS_GENERIC,
      displayName: 'RADIUS (pfSense, OPNsense, Omada, other)',
      vendorProfiles: ['pfsense', 'opnsense', 'omada', 'radius-generic-basic'],
    };
  }

  capabilities(profile) {
    const id = profile || 'radius-generic-basic';
    return getProfile(id)?.capabilities || getProfile('radius-generic-basic').capabilities;
  }

  buildAuthReply(session, limits) {
    const profile = session.vendorProfile || 'radius-generic-basic';
    const sessionTimeout = limits.sessionSeconds != null
      ? Math.min(limits.sessionSeconds, FALLBACK_SLICE_SECONDS)
      : FALLBACK_SLICE_SECONDS;
    const attrs = buildAcceptAttributes(profile, {
      sessionTimeout,
      idleTimeout: 600,
      upKbps: limits.upKbps || 0,
      downKbps: limits.downKbps || 0,
      interimInterval: DEFAULT_INTERIM_INTERVAL,
    });
    return {
      attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    };
  }

  async authorize(_session, _limits) {
    return ok({ queued: false, via: 'radius-access-request' });
  }

  async revoke(session) {
    try {
      const router = await prisma.router.findUnique({ where: { id: session.nodeId } });
      if (!router) return failed('router not found');

      const tx = session.id
        ? await prisma.transaction.findUnique({
          where: { id: session.id },
          select: { routerSessionId: true, hotspotUsername: true, subscriberMac: true },
        })
        : null;

      const username = session.username || tx?.hotspotUsername;
      if (!username) {
        return ok({ via: 'radius-coa', coaAck: false, reason: 'no_username' });
      }

      const coa = await sendDisconnect({
        router,
        username,
        routerSessionId: tx?.routerSessionId || session.routerSessionId || null,
        mac: session.mac || tx?.subscriberMac || null,
      });

      if (!coa.ok && coa.reason === 'no_coa_host') {
        return ok({ via: 'radius-coa', coaAck: false, reason: 'no_coa_host' });
      }

      return ok({
        via: 'radius-coa',
        coaAck: coa.ack === true,
        coaReason: coa.reason,
      });
    } catch (err) {
      logger.warn({ err: err.message, nodeId: session.nodeId }, 'radius revoke failed');
      return failed(err.message);
    }
  }

  async updateLimits(_session, _limits) {
    return unsupported('liveLimitChange requires CoA (Phase 15)');
  }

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
      source: 'radius-acct',
    };
  }

  provisionNodeConfig(node) {
    const secret = node.secrets?.radiusSecret || '<radius-secret-shown-once-at-create>';
    const apiBase = (process.env.API_BASE_URL || 'https://api.example.com').replace(/\/$/, '');
    const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const radiusHost = process.env.RADIUS_PUBLIC_HOST || '<radius-vps-ip>';
    const profile = node.vendorProfile || 'radius-generic-basic';
    const routerId = node.id || '<router-id>';
    const portalUrl = frontend
      ? `${frontend}/portal/${node.routerToken || '<router-token>'}`
      : `${apiBase.replace(/\/api$/, '')}/portal/${node.routerToken || '<router-token>'}`;
    const browserAuth = `${apiBase}/api/portal/radius/browserauth?NAS-Identifier=${encodeURIComponent(routerId)}`;

    const nasBlob = [
      `RADIUS server (auth):  ${radiusHost}:1812`,
      `RADIUS server (acct):  ${radiusHost}:1813`,
      `Shared secret:        ${secret}`,
      `NAS-Identifier:       ${routerId}`,
    ].join('\n');

    const vendor = vendorOwnerCopy({
      profile,
      portalUrl,
      browserAuth,
      radiusHost,
      nasId: routerId,
    });

    const nasConnectivityStep = buildNasConnectivityStep(node);

    return {
      helpSlug: 'setup-radius',
      intro:
        'Connect your hotspot controller to SpaiHub by pasting a few values. '
        + 'No MikroTik scripts. Guests pay on the SpaiHub portal; your router asks SpaiHub over RADIUS and opens Wi‑Fi.',
      needHelpWith: [
        'Admin access to your pfSense, OPNsense, Omada, or other RADIUS captive portal',
        'About 20 minutes',
        'The RADIUS shared secret SpaiHub showed you once',
      ],
      steps: [
        {
          id: 'save-secret',
          title: '1. Save your RADIUS password',
          body:
            'SpaiHub shows this shared secret only once. Tap Copy and keep it offline. '
            + 'If you lost it, use Rotate RADIUS secret on the router row.',
          fields: [
            { label: 'RADIUS shared secret', value: secret, secret: true },
          ],
        },
        {
          id: 'copy-server',
          title: '2. Copy the SpaiHub RADIUS server details',
          body:
            'In your router or controller, open RADIUS / Authentication settings and paste these one by one. '
            + 'NAS-Identifier must be exactly your SpaiHub router id — otherwise SpaiHub ignores the router.',
          fields: [
            { label: 'RADIUS server (auth)', value: `${radiusHost}:1812` },
            { label: 'RADIUS server (accounting)', value: `${radiusHost}:1813` },
            { label: 'NAS-Identifier (SpaiHub router id)', value: routerId },
            { label: 'Shared secret', value: secret, secret: true },
          ],
        },
        ...(nasConnectivityStep ? [nasConnectivityStep] : []),
        {
          id: 'vendor-portal',
          title: vendor.stepTitle,
          body: vendor.stepBody,
          fields: vendor.fields,
        },
        {
          id: 'test-buy',
          title: '4. Sell a test package',
          body:
            'On a phone, open the guest Wi‑Fi, complete the SpaiHub portal, and buy a small time package. '
            + 'You should get online. On pfSense, Kick is best-effort — Wi‑Fi may linger until the time limit.',
        },
      ],
      artifacts: [
        { id: 'radius', title: 'RADIUS NAS settings', kind: 'text', body: nasBlob },
        { id: 'vendor', title: vendor.artifactTitle, kind: 'text', body: vendor.artifactBody },
      ],
      checklist: [
        'Saved the RADIUS shared secret',
        'Entered RADIUS host, ports, secret, and NAS-Identifier on the controller',
        ...(nasConnectivityStep ? ['Set NAS public IP or WireGuard in SpaiHub if you use Kick'] : []),
        ...vendor.checklist,
        'Test purchase gets the phone online',
      ],
      scriptOrder: ['radius', 'vendor'],
    };
  }
}

function buildNasConnectivityStep(node) {
  const clientIp = String(node?.radiusClientIp || '').trim();
  const wgTunnel = String(node?.wireguardTunnelIp || '').trim();
  const wgKey = String(node?.wireguardPublicKey || '').trim();
  const fields = [];
  if (clientIp) fields.push({ label: 'NAS public IP (SpaiHub)', value: clientIp });
  if (wgTunnel) fields.push({ label: 'WireGuard tunnel IP (on SpaiHub VPS)', value: wgTunnel });
  if (wgKey) fields.push({ label: 'Your WireGuard public key', value: wgKey });

  return {
    id: 'nas-connectivity',
    title: '3. Optional — NAS IP, WireGuard, and Kick',
    body:
      'Kick sends a RADIUS Disconnect to your firewall. SpaiHub needs either your NAS public IP or a WireGuard tunnel IP '
      + '(edit this router in SpaiHub → set **NAS public IP** / **WireGuard**). pfSense Kick is approximate — captive Wi‑Fi may linger. '
      + 'The paid session still ends in SpaiHub either way.',
    fields,
  };
}

function vendorOwnerCopy({ profile, portalUrl, browserAuth, radiusHost, nasId }) {
  switch (profile) {
    case 'pfsense':
      return {
        stepTitle: '3. Finish pfSense captive portal',
        stepBody:
          'In pfSense go to Services → Captive Portal → your zone → RADIUS. '
          + 'Paste the server, ports, secret, and NAS Identifier from step 2. '
          + 'Set the external portal / login page to the SpaiHub portal URL below. Turn on RADIUS accounting if you see the option.',
        fields: [
          { label: 'SpaiHub portal URL', value: portalUrl },
          { label: 'Where to click', value: 'Services → Captive Portal → your zone → RADIUS' },
        ],
        artifactTitle: 'pfSense captive portal',
        artifactBody: [
          'Services → Captive Portal → your zone → RADIUS',
          `Primary RADIUS server: ${radiusHost}`,
          'Ports: 1812 (auth) / 1813 (acct)',
          `NAS Identifier: ${nasId}`,
          `Portal URL: ${portalUrl}`,
          'Enable RADIUS accounting / interim updates when available.',
          'Kick is not available on pfSense — sessions end at the time limit.',
        ].join('\n'),
        checklist: [
          'Configured pfSense Captive Portal RADIUS + portal URL',
        ],
      };
    case 'opnsense':
      return {
        stepTitle: '3. Finish OPNsense captive portal',
        stepBody:
          'In OPNsense go to Services → Captive Portal → Zones → your zone → RADIUS. '
          + 'Paste the values from step 2. Point the captive template / redirect at the SpaiHub portal URL. '
          + 'Sell time packages only on this site until SpaiHub marks OPNsense as fully verified.',
        fields: [
          { label: 'SpaiHub portal URL', value: portalUrl },
          { label: 'Where to click', value: 'Services → Captive Portal → Zones → RADIUS' },
        ],
        artifactTitle: 'OPNsense captive portal',
        artifactBody: [
          'Services → Captive Portal → Zones → your zone → RADIUS',
          `Server: ${radiusHost}`,
          'Ports: 1812 / 1813',
          `NAS Identifier: ${nasId}`,
          `Portal URL: ${portalUrl}`,
          'Experimental in SpaiHub — time packages only.',
        ].join('\n'),
        checklist: [
          'Configured OPNsense RADIUS + portal redirect',
        ],
      };
    case 'omada':
      return {
        stepTitle: '3. Finish Omada external portal',
        stepBody:
          'In the Omada Controller open Settings → Authentication → RADIUS Profile. '
          + 'Paste the SpaiHub server, secret, and NAS-ID from step 2. '
          + 'Set External Portal to the SpaiHub portal URL (preferred). '
          + 'If the controller needs a bounce URL instead, use the browserauth link.',
        fields: [
          { label: 'SpaiHub portal URL (preferred)', value: portalUrl },
          { label: 'Alternate browserauth URL', value: browserAuth },
          { label: 'Where to click', value: 'Settings → Authentication → RADIUS Profile' },
        ],
        artifactTitle: 'TP-Link Omada external RADIUS portal',
        artifactBody: [
          'Omada Controller → Settings → Authentication → RADIUS Profile',
          `Auth ${radiusHost}:1812 · Acct ${radiusHost}:1813`,
          `NAS-ID: ${nasId}`,
          `External Portal: ${portalUrl}`,
          `Or browserauth: ${browserAuth}`,
          'Message-Authenticator required on Access-Request.',
          'Kick / Disconnect comes later — sessions end at the time limit for now.',
        ].join('\n'),
        checklist: [
          'Created Omada RADIUS profile and set External Portal',
        ],
      };
    default:
      return {
        stepTitle: '3. Finish your captive portal',
        stepBody:
          'In your NAS or controller, create a RADIUS client with the values from step 2. '
          + 'Point the guest login / external auth page at the SpaiHub portal URL.',
        fields: [
          { label: 'SpaiHub portal URL', value: portalUrl },
        ],
        artifactTitle: 'Generic RADIUS NAS',
        artifactBody: [
          `RADIUS auth ${radiusHost}:1812 · acct ${radiusHost}:1813`,
          `NAS-Identifier: ${nasId}`,
          `Portal: ${portalUrl}`,
        ].join('\n'),
        checklist: [
          'Pointed the captive portal at the SpaiHub portal URL',
        ],
      };
  }
}
