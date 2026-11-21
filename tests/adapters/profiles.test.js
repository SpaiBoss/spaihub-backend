import { describe, it, expect } from 'vitest';
import {
  BUILT_IN_PROFILES,
  DEFAULT_PROFILE_BY_ADAPTER,
  listProfiles,
  getProfile,
  resolveProfile,
  applyProfileOverride,
  ProfileError,
  isCapabilitySellable,
  sellableCapabilities,
  SELLING_CAPABILITIES,
} from '../../src/adapters/profiles/index.js';
import { validateCapabilitySet, VERIFICATION } from '../../src/adapters/capabilities.js';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';

describe('built-in profiles', () => {
  it('every profile has a valid capability set', () => {
    for (const profile of listProfiles()) {
      expect(validateCapabilitySet(profile.capabilities).ok, profile.id).toBe(true);
    }
  });

  it('every adapter default profile exists and belongs to that adapter', () => {
    for (const [adapter, profileId] of Object.entries(DEFAULT_PROFILE_BY_ADAPTER)) {
      expect(BUILT_IN_PROFILES[profileId].adapterType).toBe(adapter);
    }
  });

  it('the mikrotik profile is the frozen MikroTik capability set', () => {
    expect(getProfile('mikrotik').capabilities).toEqual(MIKROTIK_CAPABILITIES);
  });

  it('no profile turns anti-tether on', () => {
    for (const profile of listProfiles()) {
      expect(profile.capabilities.antiTether, profile.id).toBe('none');
    }
  });

  it('futureCapabilities are never part of the active set', () => {
    const omada = getProfile('omada');
    expect(omada.futureCapabilities.forceDisconnect).toBeUndefined();
    expect(omada.capabilities.forceDisconnect).toBe(true);
  });
});

describe('resolveProfile', () => {
  it('defaults to the mikrotik profile', () => {
    expect(resolveProfile().id).toBe('mikrotik');
    expect(resolveProfile({ adapterType: 'mikrotik' }).id).toBe('mikrotik');
  });

  it('uses the adapter default profile when no vendor profile is named', () => {
    expect(resolveProfile({ adapterType: 'radius-generic' }).id).toBe('radius-generic-basic');
    expect(resolveProfile({ adapterType: 'opennds' }).id).toBe('opennds');
  });

  it('resolves named vendor profiles', () => {
    expect(resolveProfile({ adapterType: 'radius-generic', vendorProfile: 'omada' }).id).toBe('omada');
  });

  it('rejects a vendor profile that belongs to another adapter', () => {
    expect(() => resolveProfile({ adapterType: 'opennds', vendorProfile: 'omada' })).toThrow(ProfileError);
  });

  it('rejects unknown adapters and profiles, and reserved UniFi', () => {
    expect(() => resolveProfile({ adapterType: 'cisco' })).toThrow(/Unknown adapter/);
    expect(() => resolveProfile({ adapterType: 'radius-generic', vendorProfile: 'nope' })).toThrow(ProfileError);
    expect(() => resolveProfile({ adapterType: 'unifi' })).toThrow(/not implemented/);
  });
});

describe('verification rule: unverified is never sellable', () => {
  it('a flag that is on but unverified is not sellable', () => {
    const caps = { ...MIKROTIK_CAPABILITIES, verification: VERIFICATION.UNVERIFIED };
    expect(isCapabilitySellable(caps, {}, 'timeLimit')).toBe(false);
  });

  it('reported, verified-docs and lab-tested are sellable', () => {
    for (const verification of [VERIFICATION.REPORTED, VERIFICATION.VERIFIED_DOCS, VERIFICATION.LAB_TESTED]) {
      const caps = { ...MIKROTIK_CAPABILITIES, verification };
      expect(isCapabilitySellable(caps, {}, 'timeLimit'), verification).toBe(true);
    }
  });

  it('a disabled flag is never sellable whatever its verification', () => {
    expect(isCapabilitySellable(MIKROTIK_CAPABILITIES, {}, 'antiTether')).toBe(false);
  });

  it('per-flag verification overrides the profile-level value', () => {
    const opnsense = getProfile('opnsense');
    expect(isCapabilitySellable(opnsense.capabilities, opnsense.flagVerification, 'timeLimit')).toBe(true);
    const sellable = sellableCapabilities(opnsense.capabilities, opnsense.flagVerification);
    expect(sellable.timeLimit).toBe(true);
    expect(sellable.perUserSpeed).toBe('none');
    expect(sellable.dataCap).toBe('none');
  });

  it('sellableCapabilities forces unverified selling flags off and leaves others unchanged', () => {
    const caps = {
      ...MIKROTIK_CAPABILITIES,
      verification: VERIFICATION.UNVERIFIED,
      interimAccounting: true,
    };
    const out = sellableCapabilities(caps, {});
    for (const key of SELLING_CAPABILITIES) {
      expect(out[key] === false || out[key] === 'none', key).toBe(true);
    }
    expect(out.interimAccounting).toBe(true);
  });

  it('the generic profile cannot sell more than time', () => {
    const generic = getProfile('radius-generic-basic');
    const out = sellableCapabilities(generic.capabilities, generic.flagVerification);
    expect(out.timeLimit).toBe(true);
    expect(out.dataCap).toBe('none');
    expect(out.perUserSpeed).toBe('none');
  });
});

describe('applyProfileOverride', () => {
  it('returns the profile unchanged without an override', () => {
    expect(applyProfileOverride(getProfile('opnsense'), null)).toBe(getProfile('opnsense'));
  });

  it('applies lab results over the built-in flags', () => {
    const base = getProfile('opnsense');
    const next = applyProfileOverride(base, {
      capabilities: { perUserSpeed: 'hard', verification: VERIFICATION.LAB_TESTED },
      flagVerification: { timeLimit: VERIFICATION.LAB_TESTED },
    });
    expect(next.capabilities.perUserSpeed).toBe('hard');
    expect(next.flagVerification.timeLimit).toBe(VERIFICATION.LAB_TESTED);
    expect(isCapabilitySellable(next.capabilities, next.flagVerification, 'perUserSpeed')).toBe(true);
    // The built-in profile is untouched.
    expect(base.capabilities.perUserSpeed).toBe('none');
  });

  it('rejects invalid values and unknown keys', () => {
    const base = getProfile('opnsense');
    expect(() => applyProfileOverride(base, { capabilities: { perUserSpeed: 'warp' } })).toThrow();
    expect(() => applyProfileOverride(base, { flagVerification: { bogus: 'lab-tested' } })).toThrow(ProfileError);
    expect(() => applyProfileOverride(base, { flagVerification: { timeLimit: 'maybe' } })).toThrow(ProfileError);
  });
});
