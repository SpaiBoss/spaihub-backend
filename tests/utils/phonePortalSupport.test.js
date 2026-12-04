import { describe, expect, it } from 'vitest';
import { normalizePortalSupportWhatsApp } from '../../src/utils/phone.js';

describe('normalizePortalSupportWhatsApp', () => {
  it('accepts local 9-digit mobile', () => {
    expect(normalizePortalSupportWhatsApp('677 123 456')).toBe('237677123456');
  });

  it('accepts full international', () => {
    expect(normalizePortalSupportWhatsApp('237677123456')).toBe('237677123456');
  });

  it('rejects invalid numbers', () => {
    expect(normalizePortalSupportWhatsApp('12345')).toBe(null);
    expect(normalizePortalSupportWhatsApp('')).toBe(null);
  });
});