/** Enabled by default; set PORTAL_PROMOS_ENABLED=false to turn off platform-wide. */
export function isPortalPromosEnabled(env = process.env) {
  return String(env.PORTAL_PROMOS_ENABLED ?? 'true').toLowerCase() !== 'false';
}

export function isAccessClassesEnabled(env = process.env) {
  return String(env.ACCESS_CLASSES_ENABLED || '').toLowerCase() === 'true';
}