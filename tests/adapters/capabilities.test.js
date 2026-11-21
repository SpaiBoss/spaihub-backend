import { describe, it, expect } from 'vitest';
import {
  EMPTY_CAPABILITIES,
  CAPABILITY_KEYS,
  validateCapabilitySet,
  buildCapabilitySet,
  PER_USER_SPEED,
  DATA_CAP,
  VERIFICATION,
} from '../../src/adapters/capabilities.js';

describe('capability model', () => {
  it('has exactly the flags from the spec', () => {
    expect([...CAPABILITY_KEYS].sort()).toEqual(
      [
        'timeLimit',
        'idleTimeout',
        'perUserSpeed',
        'dataCap',
        'forceDisconnect',
        'liveLimitChange',
        'antiTether',
        'interimAccounting',
        'verification',
      ].sort()
    );
  });

  it('enum values match the spec', () => {
    expect(Object.values(PER_USER_SPEED)).toEqual(['none', 'threshold', 'hard']);
    expect(Object.values(DATA_CAP)).toEqual(['router', 'accounting-fallback', 'none']);
    expect(Object.values(VERIFICATION)).toEqual(['verified-docs', 'reported', 'unverified', 'lab-tested']);
  });

  it('the empty set is valid, disabled, and unverified', () => {
    expect(validateCapabilitySet(EMPTY_CAPABILITIES)).toEqual({ ok: true, errors: [] });
    expect(EMPTY_CAPABILITIES.timeLimit).toBe(false);
    expect(EMPTY_CAPABILITIES.verification).toBe('unverified');
  });

  it('reports every kind of problem', () => {
    const { ok, errors } = validateCapabilitySet({
      ...EMPTY_CAPABILITIES,
      timeLimit: 'yes',
      dataCap: 'maybe',
      bogus: true,
    });
    expect(ok).toBe(false);
    expect(errors).toEqual(
      expect.arrayContaining([
        'unknown capability "bogus"',
        'timeLimit must be a boolean',
        'dataCap must be one of: router, accounting-fallback, none',
      ])
    );
  });

  it('rejects non-objects', () => {
    expect(validateCapabilitySet(null).ok).toBe(false);
    expect(validateCapabilitySet([]).ok).toBe(false);
    expect(validateCapabilitySet('x').ok).toBe(false);
  });

  it('buildCapabilitySet merges over the empty set and freezes', () => {
    const caps = buildCapabilitySet({ timeLimit: true, perUserSpeed: 'hard' });
    expect(caps.timeLimit).toBe(true);
    expect(caps.perUserSpeed).toBe('hard');
    expect(caps.dataCap).toBe('none');
    expect(Object.isFrozen(caps)).toBe(true);
  });

  it('buildCapabilitySet throws on invalid input', () => {
    expect(() => buildCapabilitySet({ perUserSpeed: 'fast' })).toThrow(/Invalid capability set/);
  });
});
