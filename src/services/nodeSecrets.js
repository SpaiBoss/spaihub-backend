import crypto from 'node:crypto';
import { ADAPTER_SECRET_KINDS } from '../adapters/types.js';

/**
 * Per-node secrets for non-MikroTik adapters.
 *
 * - Agent token (openNDS agent): shown once, stored only as a SHA-256 hash.
 * - RADIUS shared secret: must be recoverable by the RADIUS service, so it is stored encrypted
 *   (AES-256-GCM). Shown once to the owner.
 *
 * Secrets are never logged and never returned by list endpoints. Rotation replaces the stored
 * value; the old one stops working immediately.
 */

export const AGENT_TOKEN_PREFIX = 'sha_';

function secretError(message) {
  const err = new Error(message);
  err.statusCode = 503;
  err.code = 'NODE_SECRETS_UNCONFIGURED';
  return err;
}

function encryptionKey() {
  const raw = (process.env.NODE_SECRETS_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (!raw) throw secretError('Node secret encryption is not configured on this server');
  const buf = Buffer.from(raw, 'hex');
  if (buf.length !== 32) throw secretError('NODE_SECRETS_ENCRYPTION_KEY must be 32-byte hex');
  return buf;
}

export function hashAgentToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/** @returns {{ token: string, hash: string }} The plain token is returned once and never stored. */
export function generateAgentToken() {
  const token = `${AGENT_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  return { token, hash: hashAgentToken(token) };
}

/** Constant-time check of a presented token against a stored hash. */
export function verifyAgentToken(token, storedHash) {
  if (!token || !storedHash) return false;
  const a = Buffer.from(hashAgentToken(token), 'hex');
  const b = Buffer.from(String(storedHash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 32 random bytes as a printable secret (RADIUS recommends 22+ characters). */
export function generateRadiusSecret() {
  return crypto.randomBytes(24).toString('base64url');
}

export function encryptNodeSecret(plain) {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptNodeSecret(packed) {
  const key = encryptionKey();
  const [ivH, tagH, dataH] = String(packed || '').split(':');
  if (!ivH || !tagH || !dataH) throw secretError('Stored node secret is corrupt');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivH, 'hex'));
  decipher.setAuthTag(Buffer.from(tagH, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataH, 'hex')), decipher.final()]).toString('utf8');
}

/**
 * Secrets a node needs, by adapter. `data` is for prisma.router.create/update; `secrets` is shown to
 * the owner once.
 *
 * @param {string} adapterType
 * @returns {{ data: object, secrets: { agentToken?: string, radiusSecret?: string } }}
 */
export function generateSecretsForAdapter(adapterType) {
  const data = {};
  const secrets = {};
  const kinds = ADAPTER_SECRET_KINDS[adapterType] ?? [];

  if (kinds.includes('agent')) {
    const { token, hash } = generateAgentToken();
    data.agentTokenRef = hash;
    secrets.agentToken = token;
  }
  if (kinds.includes('radius')) {
    const radiusSecret = generateRadiusSecret();
    data.radiusSecretRef = encryptNodeSecret(radiusSecret);
    secrets.radiusSecret = radiusSecret;
  }
  return { data, secrets };
}

/**
 * Rotate one kind of secret for an existing node. Returns the new plain value once.
 * @param {string} adapterType
 * @param {'agent'|'radius'} kind
 * @returns {{ data: object, secrets: object }|null} null when the adapter has no such secret
 */
export function rotateSecretForAdapter(adapterType, kind) {
  const kinds = ADAPTER_SECRET_KINDS[adapterType] ?? [];
  if (!kinds.includes(kind)) return null;
  const only = {};
  const full = generateSecretsForAdapter(adapterType);
  if (kind === 'agent') {
    only.data = { agentTokenRef: full.data.agentTokenRef };
    only.secrets = { agentToken: full.secrets.agentToken };
  } else {
    only.data = { radiusSecretRef: full.data.radiusSecretRef };
    only.secrets = { radiusSecret: full.secrets.radiusSecret };
  }
  return only;
}
