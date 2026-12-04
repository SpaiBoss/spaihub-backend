import { afterEach, describe, expect, it } from 'vitest';
import { getContactWhatsApp, getPlatformFeePercent } from '../../src/utils/platformConfig.js';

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
  });
});