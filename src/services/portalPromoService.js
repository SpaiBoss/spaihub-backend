import prisma from '../utils/prisma.js';
import { resolveStoredLogoUrl } from '../utils/portalBranding.js';

const RETRY_DAYS = [1, 3, 7];

export async function ensurePlatformSettings() {
  return prisma.portalPromoPlatformSettings.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
}

export function resolvePromoImageUrl(imageKey, req) {
  if (!imageKey) return null;
  const stored = imageKey.startsWith('promos/') ? imageKey : `promos/${imageKey}`;
  return resolveStoredLogoUrl(stored, req);
}

export function apiCtaTypeFromDb(ctaType) {
  if (ctaType === 'WHATSAPP') return 'whatsapp';
  if (ctaType === 'TEL') return 'tel';
  return 'url';
}

export function dbCtaTypeFromApi(ctaType) {
  const t = String(ctaType || '').toLowerCase();
  if (t === 'whatsapp') return 'WHATSAPP';
  if (t === 'tel' || t === 'phone') return 'TEL';
  return 'URL';
}

function mapCta(item) {
  return {
    ctaType: apiCtaTypeFromDb(item.ctaType),
    ctaValue: item.ctaValue,
    ctaMessage: item.ctaMessage || undefined,
  };
}

function mapPlatformItem(item, req) {
  return {
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    imageUrl: resolvePromoImageUrl(item.imageKey, req),
    isActive: item.isActive,
    ...mapCta(item),
  };
}

function mapOwnerSlide(slide, req) {
  return {
    id: slide.id,
    title: slide.title,
    subtitle: slide.subtitle,
    imageUrl: resolvePromoImageUrl(slide.imageKey, req),
    imageKey: slide.imageKey || undefined,
    ctaMessage: slide.ctaMessage || undefined,
    ...mapCta(slide),
  };
}

export function ownerCarouselActive(subscription, owner) {
  if (!owner?.portalPromosAllowed) return false;
  if (!subscription) return false;
  if (subscription.status === 'COMP') return true;
  if (subscription.status === 'ACTIVE') return true;
  return false;
}

export async function resolvePortalPromos({ locationId, owner, req }) {
  const settings = await ensurePlatformSettings();
  if (settings.globalKillSwitch) {
    return { spaihubPromos: [], ownerPromos: [] };
  }

  const now = new Date();
  const platformRows = await prisma.portalPromoPlatformItem.findMany({
    where: {
      isActive: true,
      OR: [
        { activeFrom: null, activeTo: null },
        { activeFrom: { lte: now }, activeTo: null },
        { activeFrom: null, activeTo: { gte: now } },
        { activeFrom: { lte: now }, activeTo: { gte: now } },
      ],
    },
    orderBy: { sortOrder: 'asc' },
  });

  const subscription = await prisma.locationPortalPromoSubscription.findUnique({
    where: { locationId },
  });

  let ownerPromos = [];
  if (ownerCarouselActive(subscription, owner)) {
    const slides = await prisma.locationOwnerPromoSlide.findMany({
      where: { locationId },
      orderBy: { sortOrder: 'asc' },
      take: settings.maxOwnerSlides,
    });
    ownerPromos = slides.map((s) => mapOwnerSlide(s, req));
  }

  return {
    spaihubPromos: platformRows.map((r) => mapPlatformItem(r, req)),
    ownerPromos,
  };
}

export function subscriptionPriceXaf(subscription, settings) {
  if (subscription?.priceOverrideXaf != null) return subscription.priceOverrideXaf;
  return settings.defaultPriceXaf;
}

export function addMonths(date, months) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

export function shouldRetryPastDue(subscription, now = new Date()) {
  if (subscription.status !== 'PAST_DUE' || !subscription.pastDueSince) return false;
  const start = new Date(subscription.pastDueSince);
  const dayMs = 24 * 60 * 60 * 1000;
  const elapsedDays = Math.floor((now - start) / dayMs);
  const target = RETRY_DAYS[subscription.retryCount] ?? null;
  if (target == null) return false;
  return elapsedDays >= target;
}

export { RETRY_DAYS };