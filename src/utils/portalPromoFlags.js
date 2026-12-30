/** @deprecated Portal promos use VITE_PORTAL_PROMOS_ENABLED on the frontend build only. */
export function isPortalPromosEnabled() {
  return true;
}

export function isAccessClassesEnabled(env = process.env) {
  return String(env.ACCESS_CLASSES_ENABLED || '').toLowerCase() === 'true';
}