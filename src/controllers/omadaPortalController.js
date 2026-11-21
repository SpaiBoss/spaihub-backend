import prisma from '../utils/prisma.js';
import logger from '../utils/logger.js';

/**
 * Omada external portal / browserauth entry.
 *
 * Omada Controllers can redirect clients to an external portal. We bounce them to the SpaiHub
 * captive portal for the matching RADIUS node (NAS-Identifier / router id).
 *
 * Typical query: clientMac, clientIp, apMac, ssidName, radioId, site, ...
 * Path: GET/POST /api/portal/radius/browserauth  (and /api/omada/browserauth alias)
 */
export async function omadaBrowserAuth(req, res, next) {
  try {
    const q = { ...req.query, ...req.body };
    const nasId = String(q.nasId || q['NAS-Identifier'] || q.gateway || q.routerId || '').trim();
    const clientMac = String(q.clientMac || q.mac || '').trim() || null;
    const clientIp = String(q.clientIp || q.ip || '').trim() || null;

    // Prefer explicit router id; Omada "site" is not SpaiHub's id, so owners should put the
    // router id in a custom field or use the dedicated portal URL /portal/:routerToken.
    let router = null;
    if (nasId) {
      router = await prisma.router.findFirst({
        where: { id: nasId, isActive: true, adapterType: 'radius-generic' },
      });
    }

    if (!router) {
      logger.warn({ nasId }, 'omada browserauth: unknown NAS');
      return res.status(404).send('Unknown gateway — open the SpaiHub portal URL for this router');
    }

    const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    if (!frontend) return res.status(503).send('Portal is not configured');

    const params = new URLSearchParams();
    if (clientMac) params.set('mac', clientMac);
    if (clientIp) params.set('ip', clientIp);
    params.set('adapter', 'radius-generic');
    params.set('vendor', 'omada');

    res.redirect(302, `${frontend}/portal/${router.routerToken}?${params.toString()}`);
  } catch (err) {
    next(err);
  }
}
