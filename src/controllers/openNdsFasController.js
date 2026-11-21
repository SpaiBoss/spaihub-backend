import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';

/**
 * openNDS FAS (Forwarding Authentication Service) entry.
 *
 * openNDS redirects the client here with gateway and client query params. We bounce them to the
 * existing SpaiHub captive portal for that node (looked up by gateway name = router id, or by a
 * configured name). No secrets in the redirect.
 *
 * Typical openNDS v9+ query: fas, tok, clientip, clientmac, gatewayname, ...
 */
export async function openNdsFas(req, res, next) {
  try {
    const q = { ...req.query, ...req.body };
    const gatewayName = String(q.gatewayname || q.gateway_name || q.redir || '').trim();
    const clientMac = String(q.clientmac || q.mac || '').trim() || null;
    const clientIp = String(q.clientip || q.ip || '').trim() || null;
    const tok = String(q.tok || q.token || '').trim() || null;

    if (!gatewayName) {
      return res.status(400).send('Missing gatewayname');
    }

    // gatewayname must be the SpaiHub router id (UUID). Do not fall back to display name —
    // duplicate names across tenants would send guests to the wrong portal.
    const router = await prisma.router.findFirst({
      where: { id: gatewayName, isActive: true, adapterType: 'opennds' },
    });
    if (!router) {
      logger.warn({ gatewayName }, 'openNDS FAS: unknown gateway');
      return res.status(404).send('Unknown gateway');
    }

    const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    if (!frontend) {
      return res.status(503).send('Portal is not configured');
    }

    const params = new URLSearchParams();
    if (clientMac) params.set('mac', clientMac);
    if (clientIp) params.set('ip', clientIp);
    if (tok) params.set('nds_tok', tok);
    params.set('adapter', 'opennds');

    const target = `${frontend}/portal/${router.routerToken}?${params.toString()}`;
    res.redirect(302, target);
  } catch (err) {
    next(err);
  }
}

/**
 * Called after SpaiHub has authorized the guest (payment/voucher). openNDS expects a redirect back
 * to the gateway with an auth token. For v9 FAS, the agent/auth path via ndsctl is preferred; this
 * endpoint exists so a future browser-auth flow can land here.
 *
 * POST /api/opennds/auth-complete  { routerId, clientMac, sessionId }
 */
export async function openNdsAuthComplete(req, res, next) {
  try {
    // Agent-authenticated. Confirms GRANT_ACCESS is queued for this agent’s own node only.
    const sessionId = String(req.body?.sessionId || '').trim();
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId is required' });
    }
    const routerId = req.router.id;
    const pending = await prisma.routerCommand.count({
      where: {
        routerId,
        executed: false,
        type: 'GRANT_ACCESS',
        payload: { path: ['sessionId'], equals: sessionId },
      },
    });
    res.json({ queued: pending > 0, pending });
  } catch (err) {
    next(err);
  }
}
