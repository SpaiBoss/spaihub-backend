import { describe, it, expect } from 'vitest';
import {
  canProfileSell,
  packageOptionsFor,
  resolveLocationCapabilities,
  validatePackageAgainstOptions,
} from '../../src/services/packageGating.js';
import { sellableCapabilities } from '../../src/adapters/profiles/sellable.js';
import { BUILT_IN_PROFILES } from '../../src/adapters/profiles/definitions.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';

const TIME = { type: 'TIME_BASED', dataCapMb: null };
const TIME_FAIR = { type: 'TIME_BASED', dataCapMb: 2048 };
const DATA = { type: 'DATA_BASED', dataCapMb: 1024 };
const ANTI = { type: 'TIME_BASED', dataCapMb: null, antiTether: true };

const PROFILE_IDS = Object.keys(BUILT_IN_PROFILES);

describe('profiles × package types matrix', () => {
  // Expected sellability: time / fair-use / data / anti-tether
  const EXPECTED = {
    mikrotik: { time: true, fair: true, data: true, anti: false },
    opennds: { time: true, fair: true, data: true, anti: false },
    pfsense: { time: true, fair: true, data: true, anti: false }, // accounting-fallback is sellable
    opnsense: { time: true, fair: false, data: false, anti: false }, // only timeLimit sellable
    omada: { time: true, fair: false, data: false, anti: false },
    'radius-generic-basic': { time: true, fair: false, data: false, anti: false },
  };

  it.each(PROFILE_IDS)('%s matches the matrix', (profileId) => {
    const expected = EXPECTED[profileId];
    expect(canProfileSell(profileId, TIME).ok, 'time').toBe(expected.time);
    expect(canProfileSell(profileId, TIME_FAIR).ok, 'fair-use').toBe(expected.fair);
    expect(canProfileSell(profileId, DATA).ok, 'data').toBe(expected.data);
    expect(canProfileSell(profileId, ANTI).ok, 'anti-tether').toBe(expected.anti);
  });

  it('pfsense data caps are approximate; opennds speed is soft', () => {
    expect(canProfileSell('pfsense', DATA).options.approximateCap).toBe(true);
    expect(canProfileSell('opennds', TIME).options.softSpeed).toBe(true);
    expect(canProfileSell('mikrotik', TIME).options.approximateCap).toBe(false);
    expect(canProfileSell('mikrotik', TIME).options.softSpeed).toBe(false);
  });

  it('unverified-only profiles cannot sell time even when the flag is on', () => {
    // Force a synthetic unverified timeLimit-only set through sellableCapabilities.
    const caps = { ...MIKROTIK_CAPABILITIES, verification: 'unverified', timeLimit: true };
    const sellable = sellableCapabilities(caps, {});
    const options = packageOptionsFor(sellable);
    expect(options.timeBased).toBe(false);
    expect(validatePackageAgainstOptions(TIME, options)).toMatch(/time limit/i);
  });
});

describe('resolveLocationCapabilities', () => {
  it('with no routers uses the MikroTik profile (packages before hardware)', () => {
    const resolved = resolveLocationCapabilities([]);
    expect(resolved.empty).toBe(true);
    expect(resolved.sellable.timeLimit).toBe(true);
    expect(resolved.sellable.dataCap).toBe('router');
    expect(packageOptionsFor(resolved.sellable).dataBased).toBe(true);
  });

  it('intersects mixed routers to the weaker set', () => {
    const resolved = resolveLocationCapabilities([
      { adapterType: 'mikrotik', vendorProfile: 'mikrotik', capabilities: MIKROTIK_CAPABILITIES },
      {
        adapterType: 'radius-generic',
        vendorProfile: 'omada',
        capabilities: BUILT_IN_PROFILES.omada.capabilities,
      },
    ]);
    // Omada has no dataCap / perUserSpeed → intersection loses them.
    expect(resolved.sellable.dataCap).toBe('none');
    expect(resolved.sellable.perUserSpeed).toBe('none');
    expect(resolved.sellable.timeLimit).toBe(true);
    expect(packageOptionsFor(resolved.sellable).dataBased).toBe(false);
  });

  it('existing MikroTik-only locations keep full options', () => {
    const resolved = resolveLocationCapabilities([
      { adapterType: 'mikrotik', capabilities: MIKROTIK_CAPABILITIES },
      { adapterType: 'mikrotik', capabilities: MIKROTIK_CAPABILITIES },
    ]);
    const options = packageOptionsFor(resolved.sellable);
    expect(options).toMatchObject({
      timeBased: true,
      dataBased: true,
      fairUseCap: true,
      perUserSpeed: true,
      antiTether: false,
      approximateCap: false,
      softSpeed: false,
    });
  });
});
