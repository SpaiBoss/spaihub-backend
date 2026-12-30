import prisma from '../utils/prisma.js';
import {
  ensurePlatformSettings,
  resolvePortalPromos,
  subscriptionPriceXaf,
} from '../services/portalPromoService.js';
import { uploadPromoImage } from '../services/promoObjectStorage.js';
import { resolvePromoImageUrl } from '../services/portalPromoService.js';
import { isAccessClassesEnabled } from '../utils/portalPromoFlags.js';
import {
  findLatestPortalPromoRenewalReference,
  refundPortalPromoCharge,
} from '../services/portalPromoRefund.js';

const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i;

export async function adminGetPortalPromoSettings(req, res, next) {
  try {
    const settings = await ensurePlatformSettings();
    res.json(settings);
  } catch (err) {
    next(err);
  }
}

export async function adminPatchPortalPromoSettings(req, res, next) {
  try {
    const data = {};
    if (req.body.defaultPriceXaf != null) data.defaultPriceXaf = Math.max(0, Number(req.body.defaultPriceXaf));
    if (req.body.maxOwnerSlides != null) data.maxOwnerSlides = Math.min(3, Math.max(1, Number(req.body.maxOwnerSlides)));
    if (req.body.globalKillSwitch != null) data.globalKillSwitch = req.body.globalKillSwitch === true;
    const settings = await prisma.portalPromoPlatformSettings.update({
      where: { id: 1 },
      data,
    });
    res.json(settings);
  } catch (err) {
    next(err);
  }
}

export async function adminListPlatformPromoItems(req, res, next) {
  try {
    const items = await prisma.portalPromoPlatformItem.findMany({ orderBy: { sortOrder: 'asc' } });
    res.json({
      items: items.map((i) => ({
        ...i,
        imageUrl: resolvePromoImageUrl(i.imageKey, req),
        ctaType: i.ctaType === 'WHATSAPP' ? 'whatsapp' : 'url',
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function adminUpsertPlatformPromoItem(req, res, next) {
  try {
    const body = req.body;
    const ctaType = body.ctaType === 'whatsapp' ? 'WHATSAPP' : 'URL';
    const payload = {
      sortOrder: Number(body.sortOrder) || 0,
      title: String(body.title || '').trim().slice(0, 120),
      subtitle: body.subtitle?.trim()?.slice(0, 200) || null,
      imageKey: body.imageKey || null,
      ctaType,
      ctaValue: String(body.ctaValue || '').trim().slice(0, 500),
      ctaMessage: body.ctaMessage?.trim()?.slice(0, 300) || null,
      isActive: body.isActive !== false,
      activeFrom: body.activeFrom ? new Date(body.activeFrom) : null,
      activeTo: body.activeTo ? new Date(body.activeTo) : null,
    };
    if (!payload.title || !payload.ctaValue) {
      return res.status(400).json({ error: 'title and ctaValue required' });
    }

    let item;
    if (body.id) {
      item = await prisma.portalPromoPlatformItem.update({
        where: { id: body.id },
        data: payload,
      });
    } else {
      item = await prisma.portalPromoPlatformItem.create({ data: payload });
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
}

export async function adminDeletePlatformPromoItem(req, res, next) {
  try {
    await prisma.portalPromoPlatformItem.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function adminPostPlatformPromoImage(req, res, next) {
  try {
    const match = String(req.body?.dataUrl || '').match(DATA_URL_RE);
    if (!match) return res.status(400).json({ error: 'Invalid image' });
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 512 * 1024) return res.status(400).json({ error: 'Too large' });
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const imageKey = await uploadPromoImage('promos/platform', buffer, ext);
    res.json({ imageKey, imageUrl: resolvePromoImageUrl(imageKey, req) });
  } catch (err) {
    next(err);
  }
}

export async function adminListPortalPromoSubscriptions(req, res, next) {
  try {
    const status = req.query.status?.trim();
    const where = status ? { status } : {};
    const rows = await prisma.locationPortalPromoSubscription.findMany({
      where,
      include: {
        location: { select: { id: true, name: true, ownerId: true, owner: { select: { email: true, name: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    res.json({ subscriptions: rows });
  } catch (err) {
    next(err);
  }
}

export async function adminGetLocationPortalPromos(req, res, next) {
  try {
    const location = await prisma.location.findUnique({
      where: { id: req.params.id },
      include: {
        owner: true,
        portalPromoSubscription: true,
        ownerPromoSlides: { orderBy: { sortOrder: 'asc' } },
        accessEngineering: true,
      },
    });
    if (!location) return res.status(404).json({ error: 'Not found' });

    const settings = await ensurePlatformSettings();
    const promos = await resolvePortalPromos({
      locationId: location.id,
      owner: location.owner,
      req,
    });

    res.json({
      location: { id: location.id, name: location.name, ownerId: location.ownerId },
      subscription: location.portalPromoSubscription,
      priceXaf: location.portalPromoSubscription
        ? subscriptionPriceXaf(location.portalPromoSubscription, settings)
        : settings.defaultPriceXaf,
      slides: location.ownerPromoSlides,
      effectivePromos: promos,
      accessEngineering: location.accessEngineering,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminPatchLocationPortalPromos(req, res, next) {
  try {
    const { id: locationId } = req.params;
    const body = req.body;

    if (body.subscription) {
      const s = body.subscription;
      await prisma.locationPortalPromoSubscription.upsert({
        where: { locationId },
        create: {
          locationId,
          status: s.status || 'CANCELLED',
          billingMode: s.billingMode === 'COMP' ? 'COMP' : 'WALLET',
          priceOverrideXaf: s.priceOverrideXaf ?? null,
          nextRenewalAt: s.nextRenewalAt ? new Date(s.nextRenewalAt) : null,
        },
        update: {
          status: s.status,
          billingMode: s.billingMode === 'COMP' ? 'COMP' : 'WALLET',
          priceOverrideXaf: s.priceOverrideXaf ?? null,
          nextRenewalAt: s.nextRenewalAt ? new Date(s.nextRenewalAt) : null,
          pastDueSince: s.pastDueSince ? new Date(s.pastDueSince) : null,
          retryCount: s.retryCount ?? undefined,
        },
      });
    }

    if (Array.isArray(body.slides)) {
      await prisma.$transaction(async (tx) => {
        await tx.locationOwnerPromoSlide.deleteMany({ where: { locationId } });
        for (let i = 0; i < Math.min(3, body.slides.length); i += 1) {
          const slide = body.slides[i];
          if (!slide?.title) continue;
          await tx.locationOwnerPromoSlide.create({
            data: {
              locationId,
              sortOrder: i,
              title: slide.title,
              subtitle: slide.subtitle || null,
              imageKey: slide.imageKey || null,
              ctaType: slide.ctaType === 'whatsapp' ? 'WHATSAPP' : 'URL',
              ctaValue: slide.ctaValue,
            },
          });
        }
      });
    }

    if (body.portalPromosAllowed != null && body.ownerId) {
      await prisma.owner.update({
        where: { id: body.ownerId },
        data: { portalPromosAllowed: body.portalPromosAllowed === true },
      });
    }

    return adminGetLocationPortalPromos(req, res, next);
  } catch (err) {
    next(err);
  }
}

export async function adminPatchLocationAccessEngineering(req, res, next) {
  try {
    if (!isAccessClassesEnabled()) {
      return res.status(403).json({ error: 'Access classes feature disabled' });
    }
    const locationId = req.params.id;
    const body = req.body;
    const data = {
      status: body.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING',
      enabledAccessClasses: Array.isArray(body.enabledAccessClasses) ? body.enabledAccessClasses : [],
      mediaEndpointUrl: body.mediaEndpointUrl?.trim() || null,
      mediaDisplayName: body.mediaDisplayName?.trim() || null,
      compoundFtaEnabled: body.compoundFtaEnabled === true,
      ftaPlaylistVersionId: body.ftaPlaylistVersionId || null,
      technicianNotes: body.technicianNotes?.trim() || null,
      completedAt: body.completedAt ? new Date(body.completedAt) : body.status === 'ACTIVE' ? new Date() : null,
    };

    const row = await prisma.locationAccessEngineering.upsert({
      where: { locationId },
      create: { locationId, ...data },
      update: data,
    });
    res.json(row);
  } catch (err) {
    next(err);
  }
}

export async function adminListFtaPlaylists(req, res, next) {
  try {
    const rows = await prisma.ftaPlaylistVersion.findMany({ orderBy: { publishedAt: 'desc' } });
    res.json({ playlists: rows });
  } catch (err) {
    next(err);
  }
}

export async function adminPatchPlatformPromoItem(req, res, next) {
  req.body = { ...req.body, id: req.params.id };
  return adminUpsertPlatformPromoItem(req, res, next);
}

/** Refund latest or specified portal promo wallet charge for an owner/location. */
export async function adminRefundPortalPromoCharge(req, res, next) {
  try {
    const { ownerId, locationId, referenceId, note, clawBackPlatformRevenue } = req.body || {};
    if (!ownerId || !locationId) {
      return res.status(400).json({ error: 'ownerId and locationId required' });
    }
    const ref =
      referenceId?.trim() ||
      (await findLatestPortalPromoRenewalReference(ownerId, locationId));
    if (!ref) return res.status(404).json({ error: 'No portal promo charge found' });

    const result = await refundPortalPromoCharge({
      ownerId,
      locationId,
      referenceId: ref,
      note: note || 'Admin refund — portal promos',
      clawBackPlatformRevenue: clawBackPlatformRevenue !== false,
    });
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function adminPatchFtaPlaylist(req, res, next) {
  req.body = { ...req.body, id: req.params.id };
  return adminUpsertFtaPlaylist(req, res, next);
}

export async function adminUpsertFtaPlaylist(req, res, next) {
  try {
    const body = req.body;
    const data = {
      regionCode: String(body.regionCode || 'CM').trim(),
      versionLabel: String(body.versionLabel || '').trim(),
      manifestKey: String(body.manifestKey || '').trim(),
      guestGuideUrl: body.guestGuideUrl?.trim() || null,
      deprecatedAt: body.deprecatedAt ? new Date(body.deprecatedAt) : null,
    };
    if (!data.versionLabel || !data.manifestKey) {
      return res.status(400).json({ error: 'versionLabel and manifestKey required' });
    }
    let row;
    if (body.id) {
      row = await prisma.ftaPlaylistVersion.update({ where: { id: body.id }, data });
    } else {
      row = await prisma.ftaPlaylistVersion.create({ data });
    }
    res.json(row);
  } catch (err) {
    next(err);
  }
}

export async function adminPortalPromoAnalytics(req, res, next) {
  try {
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const since = new Date();
    since.setDate(since.getDate() - days);
    const sinceBucket = since.toISOString().slice(0, 10);

    const grouped = await prisma.portalPromoEvent.groupBy({
      by: ['platformItemId', 'ownerSlideId', 'eventType'],
      where: { dayBucket: { gte: sinceBucket } },
      _count: true,
    });

    res.json({ since: sinceBucket, aggregates: grouped });
  } catch (err) {
    next(err);
  }
}