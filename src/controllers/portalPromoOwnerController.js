import prisma from '../utils/prisma.js';
import { uploadPromoImage } from '../services/promoObjectStorage.js';
import {
  cancelLocationPortalPromos,
  subscribeLocationPortalPromos,
} from '../services/portalPromoRenewal.js';
import {
  ensurePlatformSettings,
  resolvePromoImageUrl,
  subscriptionPriceXaf,
} from '../services/portalPromoService.js';
import { isPortalPromosEnabled } from '../utils/portalPromoFlags.js';

const MAX_IMAGE_BYTES = 512 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i;

async function assertLocationOwner(locationId, ownerId) {
  return prisma.location.findFirst({
    where: { id: locationId, ownerId },
    include: { portalPromoSubscription: true, ownerPromoSlides: { orderBy: { sortOrder: 'asc' } } },
  });
}

function mapSlide(slide, req) {
  return {
    id: slide.id,
    sortOrder: slide.sortOrder,
    title: slide.title,
    subtitle: slide.subtitle,
    imageKey: slide.imageKey,
    imageUrl: resolvePromoImageUrl(slide.imageKey, req),
    ctaType: slide.ctaType === 'WHATSAPP' ? 'whatsapp' : 'url',
    ctaValue: slide.ctaValue,
  };
}

export async function getLocationPortalPromos(req, res, next) {
  try {
    if (!isPortalPromosEnabled()) {
      return res.json({ enabled: false });
    }
    const { locationId } = req.params;
    const location = await assertLocationOwner(locationId, req.owner.id);
    if (!location) return res.status(404).json({ error: 'Location not found' });

    const settings = await ensurePlatformSettings();
    const sub = location.portalPromoSubscription;
    const priceXaf = sub ? subscriptionPriceXaf(sub, settings) : settings.defaultPriceXaf;

    res.json({
      enabled: true,
      portalPromosAllowed: req.owner.portalPromosAllowed !== false,
      priceXaf,
      maxSlides: settings.maxOwnerSlides,
      subscription: sub
        ? {
          status: sub.status,
          nextRenewalAt: sub.nextRenewalAt,
          billingMode: sub.billingMode,
        }
        : { status: 'CANCELLED' },
      slides: location.ownerPromoSlides.map((s) => mapSlide(s, req)),
    });
  } catch (err) {
    next(err);
  }
}

export async function patchLocationPortalPromos(req, res, next) {
  try {
    if (!isPortalPromosEnabled()) {
      return res.status(403).json({ error: 'Portal promos disabled' });
    }
    const { locationId } = req.params;
    const location = await assertLocationOwner(locationId, req.owner.id);
    if (!location) return res.status(404).json({ error: 'Location not found' });

    const sub = location.portalPromoSubscription;
    if (!sub || !['ACTIVE', 'COMP'].includes(sub.status)) {
      return res.status(403).json({ error: 'Subscribe to edit portal promos' });
    }

    const slides = Array.isArray(req.body?.slides) ? req.body.slides.slice(0, 3) : null;
    if (!slides) return res.status(400).json({ error: 'slides array required' });

    await prisma.$transaction(async (tx) => {
      await tx.locationOwnerPromoSlide.deleteMany({ where: { locationId } });
      for (let i = 0; i < slides.length; i += 1) {
        const s = slides[i];
        if (!s?.title?.trim() || !s?.ctaValue?.trim()) continue;
        await tx.locationOwnerPromoSlide.create({
          data: {
            locationId,
            sortOrder: i,
            title: s.title.trim().slice(0, 120),
            subtitle: s.subtitle?.trim()?.slice(0, 200) || null,
            imageKey: s.imageKey || null,
            ctaType: s.ctaType === 'whatsapp' ? 'WHATSAPP' : 'URL',
            ctaValue: s.ctaValue.trim().slice(0, 500),
          },
        });
      }
    });

    const updated = await assertLocationOwner(locationId, req.owner.id);
    res.json({ slides: updated.ownerPromoSlides.map((s) => mapSlide(s, req)) });
  } catch (err) {
    next(err);
  }
}

export async function postLocationPortalPromosSubscribe(req, res, next) {
  try {
    if (!isPortalPromosEnabled()) {
      return res.status(403).json({ error: 'Portal promos disabled' });
    }
    const result = await subscribeLocationPortalPromos(req.params.locationId, req.owner.id);
    if (!result.ok) {
      return res.status(400).json({
        error: result.error,
        requiredXaf: result.requiredXaf,
      });
    }
    res.json({ subscription: result.subscription });
  } catch (err) {
    next(err);
  }
}

export async function postLocationPortalPromosCancel(req, res, next) {
  try {
    const result = await cancelLocationPortalPromos(req.params.locationId, req.owner.id);
    if (!result.ok) return res.status(404).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getPortalPromosOverview(req, res, next) {
  try {
    if (!isPortalPromosEnabled()) {
      return res.json({ enabled: false });
    }
    const settings = await ensurePlatformSettings();
    const locations = await prisma.location.findMany({
      where: { ownerId: req.owner.id },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        portalPromoSubscription: { select: { status: true, nextRenewalAt: true } },
      },
    });
    const priceXaf = subscriptionPriceXaf(null, settings);
    res.json({
      enabled: true,
      priceXaf,
      portalPromosAllowed: req.owner.portalPromosAllowed !== false,
      locations: locations.map((loc) => ({
        id: loc.id,
        name: loc.name,
        subscriptionStatus: loc.portalPromoSubscription?.status || 'CANCELLED',
        nextRenewalAt: loc.portalPromoSubscription?.nextRenewalAt || null,
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function postLocationPortalPromoImage(req, res, next) {
  try {
    const { locationId } = req.params;
    const location = await assertLocationOwner(locationId, req.owner.id);
    if (!location) return res.status(404).json({ error: 'Location not found' });

    const match = String(req.body?.dataUrl || '').match(DATA_URL_RE);
    if (!match) return res.status(400).json({ error: 'Invalid image dataUrl' });

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: 'Image too large (max 512 KB)' });
    }

    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const imageKey = await uploadPromoImage(`promos/owner/${locationId}`, buffer, ext);
    res.json({ imageKey, imageUrl: resolvePromoImageUrl(imageKey, req) });
  } catch (err) {
    next(err);
  }
}