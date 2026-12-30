export function isPortalPromosEnabled(env = process.env) {
  return String(env.PORTAL_PROMOS_ENABLED || '').toLowerCase() === 'true';
}

export function isAccessClassesEnabled(env = process.env) {
  return String(env.ACCESS_CLASSES_ENABLED || '').toLowerCase() === 'true';
}