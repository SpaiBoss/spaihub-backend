/** Fail fast in production when critical env vars are missing. */
export function assertProductionEnv() {
  if (process.env.NODE_ENV !== 'production') return;

  const required = ['API_BASE_URL', 'FRONTEND_URL', 'DATABASE_URL', 'JWT_SECRET', 'TOTP_ENCRYPTION_KEY'];
  const missing = required.filter((key) => !process.env[key]?.trim());

  if (missing.length > 0) {
    throw new Error(`Missing required production env: ${missing.join(', ')}`);
  }

  // When owners can add openNDS / RADIUS nodes, require a dedicated encryption key so
  // TOTP material is not the only key that can decrypt every RADIUS shared secret.
  const agnostic = String(process.env.ROUTER_AGNOSTIC_ENABLED || '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(agnostic) && !process.env.NODE_SECRETS_ENCRYPTION_KEY?.trim()) {
    throw new Error('Missing required production env: NODE_SECRETS_ENCRYPTION_KEY (required when ROUTER_AGNOSTIC_ENABLED)');
  }
}
