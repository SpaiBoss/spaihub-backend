import { describe, expect, it } from 'vitest';
import { ownerCarouselActive, shouldRetryPastDue } from '../../src/services/portalPromoService.js';

describe('portalPromoService', () => {
  it('ownerCarouselActive when ACTIVE and allowed', () => {
    expect(ownerCarouselActive({ status: 'ACTIVE' }, { portalPromosAllowed: true })).toBe(true);
    expect(ownerCarouselActive({ status: 'PAST_DUE' }, { portalPromosAllowed: true })).toBe(false);
    expect(ownerCarouselActive({ status: 'ACTIVE' }, { portalPromosAllowed: false })).toBe(false);
    expect(ownerCarouselActive({ status: 'COMP' }, { portalPromosAllowed: true })).toBe(true);
  });

  it('shouldRetryPastDue on schedule days', () => {
    const pastDueSince = new Date('2026-01-01T12:00:00Z');
    expect(
      shouldRetryPastDue({ status: 'PAST_DUE', pastDueSince, retryCount: 0 }, new Date('2026-01-01T12:00:00Z'))
    ).toBe(false);
    expect(
      shouldRetryPastDue({ status: 'PAST_DUE', pastDueSince, retryCount: 0 }, new Date('2026-01-02T12:00:00Z'))
    ).toBe(true);
  });
});