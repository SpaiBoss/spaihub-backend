import crypto from 'crypto';
import prisma from '../utils/prisma.js';
import { isPortalPromosEnabled } from '../utils/portalPromoFlags.js';

export async function postPortalPromoEvent(req, res, next) {
  try {
    if (!isPortalPromosEnabled()) {
      return res.json({ ok: true, skipped: true });
    }

    const { routerToken } = req.params;
    const { eventType, slot, ownerSlideId, platformItemId } = req.body || {};

    if (!['IMPRESSION', 'CLICK'].includes(eventType) || !slot) {
      return res.status(400).json({ error: 'Invalid event' });
    }

    const router = await prisma.router.findFirst({
      where: { routerToken, isActive: true },
      select: { locationId: true },
    });
    if (!router) return res.status(404).json({ error: 'Not found' });

    const dayBucket = new Date().toISOString().slice(0, 10);
    const routerTokenHash = crypto.createHash('sha256').update(routerToken).digest('hex').slice(0, 16);

    await prisma.portalPromoEvent.create({
      data: {
        locationId: router.locationId,
        eventType,
        slot: String(slot).slice(0, 64),
        ownerSlideId: ownerSlideId || null,
        platformItemId: platformItemId || null,
        routerTokenHash,
        dayBucket,
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getOwnerPortalPromoAnalytics(req, res, next) {
  try {
    const { locationId } = req.params;
    const location = await prisma.location.findFirst({
      where: { id: locationId, ownerId: req.owner.id },
    });
    if (!location) return res.status(404).json({ error: 'Not found' });

    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const since = new Date();
    since.setDate(since.getDate() - days);
    const sinceBucket = since.toISOString().slice(0, 10);

    const grouped = await prisma.portalPromoEvent.groupBy({
      by: ['ownerSlideId', 'eventType'],
      where: {
        locationId,
        dayBucket: { gte: sinceBucket },
        ownerSlideId: { not: null },
      },
      _count: true,
    });

    res.json({ since: sinceBucket, aggregates: grouped });
  } catch (err) {
    next(err);
  }
}