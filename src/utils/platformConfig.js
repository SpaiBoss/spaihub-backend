export const OWNER_PLATFORM_FEE_MIN = 5;
export const OWNER_PLATFORM_FEE_MAX = 30;

/** Global default from env (falls back to 10). */
export function getDefaultPlatformFeePercent() {
  const value = Number(process.env.PLATFORM_FEE_PERCENT);
  if (!Number.isFinite(value) || value < 0) return 10;
  return value;
}

/** @deprecated Use getDefaultPlatformFeePercent — kept for call sites that mean the global default. */
export function getPlatformFeePercent() {
  return getDefaultPlatformFeePercent();
}

export function isValidOwnerPlatformFeeOverride(value) {
  if (value === null || value === undefined) return true;
  const n = Number(value);
  return Number.isInteger(n) && n >= OWNER_PLATFORM_FEE_MIN && n <= OWNER_PLATFORM_FEE_MAX;
}

/**
 * Effective fee for billing/UI: owner override or global default.
 * @param {{ platformFeePercent?: number | null } | null | undefined} owner
 */
export function resolvePlatformFeePercent(owner) {
  const override = owner?.platformFeePercent;
  if (override !== null && override !== undefined) {
    const n = Number(override);
    if (Number.isInteger(n) && n >= OWNER_PLATFORM_FEE_MIN && n <= OWNER_PLATFORM_FEE_MAX) {
      return n;
    }
  }
  return getDefaultPlatformFeePercent();
}

export function platformFeeXafFromFace(faceValueXaf, feePercent) {
  const face = Math.max(0, Math.floor(Number(faceValueXaf) || 0));
  const pct = Number(feePercent);
  if (!Number.isFinite(pct) || pct <= 0 || face === 0) return 0;
  return Math.floor(face * (pct / 100));
}

/** Digits-only WhatsApp number for wa.me links (e.g. 2376XXXXXXXX). */
export function getContactWhatsApp() {
  const raw = process.env.CONTACT_WHATSAPP?.trim() || '';
  return raw.replace(/\D/g, '');
}