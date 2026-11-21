import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  generateAgentToken,
  hashAgentToken,
  verifyAgentToken,
  generateRadiusSecret,
  encryptNodeSecret,
  decryptNodeSecret,
  generateSecretsForAdapter,
  rotateSecretForAdapter,
} from '../../src/services/nodeSecrets.js';

const KEY = 'ab'.repeat(32);
let saved;

beforeEach(() => {
  saved = { n: process.env.NODE_SECRETS_ENCRYPTION_KEY, t: process.env.TOTP_ENCRYPTION_KEY };
  process.env.NODE_SECRETS_ENCRYPTION_KEY = KEY;
});

afterEach(() => {
  if (saved.n === undefined) delete process.env.NODE_SECRETS_ENCRYPTION_KEY;
  else process.env.NODE_SECRETS_ENCRYPTION_KEY = saved.n;
  if (saved.t === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
  else process.env.TOTP_ENCRYPTION_KEY = saved.t;
});

describe('agent tokens', () => {
  it('are random, hashed for storage, and verifiable', () => {
    const a = generateAgentToken();
    const b = generateAgentToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashAgentToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(verifyAgentToken(a.token, a.hash)).toBe(true);
    expect(verifyAgentToken(b.token, a.hash)).toBe(false);
    expect(verifyAgentToken('', a.hash)).toBe(false);
    expect(verifyAgentToken(a.token, null)).toBe(false);
  });
});

describe('RADIUS secrets', () => {
  it('are long and unique', () => {
    const s = generateRadiusSecret();
    expect(s.length).toBeGreaterThanOrEqual(22);
    expect(generateRadiusSecret()).not.toBe(s);
  });

  it('round-trip through encryption and are not stored in clear', () => {
    const plain = generateRadiusSecret();
    const packed = encryptNodeSecret(plain);
    expect(packed).not.toContain(plain);
    expect(decryptNodeSecret(packed)).toBe(plain);
  });

  it('use a fresh IV every time', () => {
    expect(encryptNodeSecret('x')).not.toBe(encryptNodeSecret('x'));
  });

  it('reject tampered ciphertext', () => {
    const packed = encryptNodeSecret('secret');
    const [iv, tag, data] = packed.split(':');
    const tampered = `${iv}:${tag}:${data.slice(0, -2)}${data.endsWith('00') ? '11' : '00'}`;
    expect(() => decryptNodeSecret(tampered)).toThrow();
    expect(() => decryptNodeSecret('garbage')).toThrow(/corrupt/);
  });

  it('fail clearly when no key is configured, and fall back to the TOTP key', () => {
    delete process.env.NODE_SECRETS_ENCRYPTION_KEY;
    delete process.env.TOTP_ENCRYPTION_KEY;
    expect(() => encryptNodeSecret('x')).toThrow(/not configured/);

    process.env.TOTP_ENCRYPTION_KEY = 'cd'.repeat(32);
    expect(decryptNodeSecret(encryptNodeSecret('x'))).toBe('x');

    process.env.NODE_SECRETS_ENCRYPTION_KEY = 'short';
    expect(() => encryptNodeSecret('x')).toThrow(/32-byte/);
  });
});

describe('secrets per adapter', () => {
  it('mikrotik needs none, so nothing is generated', () => {
    expect(generateSecretsForAdapter('mikrotik')).toEqual({ data: {}, secrets: {} });
  });

  it('opennds gets a hashed agent token', () => {
    const { data, secrets } = generateSecretsForAdapter('opennds');
    expect(Object.keys(data)).toEqual(['agentTokenRef']);
    expect(data.agentTokenRef).toBe(hashAgentToken(secrets.agentToken));
    expect(secrets.radiusSecret).toBeUndefined();
  });

  it('radius-generic gets an encrypted RADIUS secret', () => {
    const { data, secrets } = generateSecretsForAdapter('radius-generic');
    expect(Object.keys(data)).toEqual(['radiusSecretRef']);
    expect(decryptNodeSecret(data.radiusSecretRef)).toBe(secrets.radiusSecret);
  });

  it('rotation returns only the requested kind and null when it does not apply', () => {
    const agent = rotateSecretForAdapter('opennds', 'agent');
    expect(Object.keys(agent.data)).toEqual(['agentTokenRef']);
    expect(Object.keys(agent.secrets)).toEqual(['agentToken']);
    expect(rotateSecretForAdapter('opennds', 'radius')).toBeNull();
    expect(rotateSecretForAdapter('mikrotik', 'agent')).toBeNull();
    const radius = rotateSecretForAdapter('radius-generic', 'radius');
    expect(Object.keys(radius.data)).toEqual(['radiusSecretRef']);
  });
});
