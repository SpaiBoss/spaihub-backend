import prisma from '../utils/prisma.js';
import { getDefaultPlatformPromoCatalog } from '../data/defaultPlatformPromoCatalog.js';
import { ensurePlatformSettings } from './portalPromoService.js';
import logger from '../utils/logger.js';

function resolveWhatsapp() {
  return (
    process.env.SPATRACE_SUPPORT_WHATSAPP ||
    process.env.SUPPORT_WHATSAPP ||
    '237673015082'
  );
}

/**
 * @param {{ onlyIfEmpty?: boolean; force?: boolean }} options
 * - onlyIfEmpty: skip when any catalog row exists (default false)
 * - force: upsert all default rows (updates title/subtitle/message; keeps id)
 */
export async function seedDefaultPlatformPromoCatalog(options = {}) {
  const { onlyIfEmpty = false, force = false } = options;
  await ensurePlatformSettings();

  const existing = await prisma.portalPromoPlatformItem.count();
  if (onlyIfEmpty && existing > 0) {
    return { skipped: true, reason: 'catalog_not_empty', count: existing };
  }
  if (!force && existing > 0 && !onlyIfEmpty) {
    return { skipped: true, reason: 'use_force_or_only_if_empty', count: existing };
  }

  const rows = getDefaultPlatformPromoCatalog(resolveWhatsapp());
  let upserted = 0;
  for (const row of rows) {
    const { id, sortOrder, title, subtitle, ctaType, ctaValue, ctaMessage, isActive } = row;
    await prisma.portalPromoPlatformItem.upsert({
      where: { id },
      create: {
        id,
        sortOrder,
        title,
        subtitle,
        ctaType,
        ctaValue,
        ctaMessage,
        isActive,
      },
      update: force
        ? { sortOrder, title, subtitle, ctaType, ctaValue, ctaMessage, isActive }
        : {},
    });
    upserted += 1;
  }

  return { skipped: false, upserted };
}

export async function seedDefaultPlatformPromoCatalogOnBoot() {
  try {
    const result = await seedDefaultPlatformPromoCatalog({ onlyIfEmpty: true });
    if (!result.skipped) {
      logger.info('Seeded default platform portal promo catalog', { upserted: result.upserted });
    }
  } catch (err) {
    logger.warn('Platform promo catalog seed failed', { error: err.message });
  }
}