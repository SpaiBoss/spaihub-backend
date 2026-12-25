import { afterEach, describe, expect, it } from 'vitest';
import {
  getContactWhatsApp,
  getDefaultPlatformFeePercent,
  getPlatformFeePercent,
  isValidOwnerPlatformFeeOverride,
  platformFeeXafFromFace,
  resolvePlatformFeePercent,
} from '../../src/utils/platformConfig.js';

describe('platformConfig', () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
  });

  it('getContactWhatsApp strips non-digits', () => {
    process.env.CONTACT_WHATSAPP = '2376-77-12-34-56';
    expect(getContactWhatsApp()).toBe('237677123456');
  });

  it('getPlatformFeePercent defaults to 10', () => {
    delete process.env.PLATFORM_FEE_PERCENT;
    expect(getPlatformFeePercent()).toBe(10);
    expect(getDefaultPlatformFeePercent()).toBe(10);
  });

  it('resolvePlatformFeePercent uses owner override in 5–30', () => {
    delete process.env.PLATFORM_FEE_PERCENT;
    expect(resolvePlatformFeePercent({ platformFeePercent: 5 })).toBe(5);
    expect(resolvePlatformFeePercent({ platformFeePercent: null })).toBe(10);
    expect(resolvePlatformFeePercent({})).toBe(10);
    expect(resolvePlatformFeePercent({ platformFeePercent: 99 })).toBe(10);
  });

  it('isValidOwnerPlatformFeeOverride bounds', () => {
    expect(isValidOwnerPlatformFeeOverride(null)).toBe(true);
    expect(isValidOwnerPlatformFeeOverride(5)).toBe(true);
    expect(isValidOwnerPlatformFeeOverride(30)).toBe(true);
    expect(isValidOwnerPlatformFeeOverride(4)).toBe(false);
    expect(isValidOwnerPlatformFeeOverride(31)).toBe(false);
  });

  it('platformFeeXafFromFace floors XAF', () => {
    expect(platformFeeXafFromFace(1000, 10)).toBe(100);
    expect(platformFeeXafFromFace(1000, 5)).toBe(50);
  });
});