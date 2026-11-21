import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/services/capabilityProfileService.js', () => ({
  getEffectiveProfile: vi.fn(async (id) => (
    id === 'pfsense'
      ? { presentationHints: { forceDisconnect: 'approximate' } }
      : { presentationHints: {} }
  )),
}));

import { buildKickDisconnectMeta } from '../../src/services/kickDisconnectMeta.js';

describe('buildKickDisconnectMeta', () => {
  it('marks pfSense approximate and coa ack', async () => {
    const meta = await buildKickDisconnectMeta(
      { adapterType: 'radius-generic', vendorProfile: 'pfsense' },
      { ok: true, via: 'radius-coa', coaAck: true }
    );
    expect(meta).toMatchObject({
      adapterType: 'radius-generic',
      approximate: true,
      coaAck: true,
      skipped: false,
    });
  });

  it('returns skipped unsupported', async () => {
    const meta = await buildKickDisconnectMeta(
      { adapterType: 'opnsense', vendorProfile: 'opnsense' },
      { skipped: true, code: 'unsupported' }
    );
    expect(meta.skipped).toBe(true);
    expect(meta.via).toBe('unsupported');
  });
});