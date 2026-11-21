import { describe, it, expect } from 'vitest';
import { requires, supports, CapabilityError } from '../../src/adapters/guard.js';
import { buildCapabilitySet } from '../../src/adapters/capabilities.js';

const node = (caps, extra = {}) => ({ id: 'n1', capabilities: caps, ...extra });

describe('CapabilityGuard.requires', () => {
  const caps = buildCapabilitySet({ timeLimit: true, dataCap: 'accounting-fallback', perUserSpeed: 'hard' });

  it('passes when the value is allowed', () => {
    expect(requires(node(caps), 'dataCap', ['router', 'accounting-fallback'])).toBe(true);
    expect(requires(node(caps), 'timeLimit')).toBe(true);
    expect(requires(node(caps), 'perUserSpeed', ['threshold', 'hard'])).toBe(true);
  });

  it('throws a CapabilityError naming the missing capability', () => {
    expect(() => requires(node(caps), 'dataCap', ['router'])).toThrow(CapabilityError);
    try {
      requires(node(caps), 'forceDisconnect');
    } catch (err) {
      expect(err.code).toBe('CAPABILITY_MISSING');
      expect(err.statusCode).toBe(422);
      expect(err.capability).toBe('forceDisconnect');
      expect(err.required).toEqual([true]);
      expect(err.actual).toBe(false);
      expect(err.nodeId).toBe('n1');
      expect(err.message).toMatch(/forceDisconnect/);
    }
  });

  it('a node with no capabilities fails every requirement', () => {
    expect(() => requires({ id: 'x' }, 'timeLimit')).toThrow(CapabilityError);
    expect(() => requires(node(null), 'timeLimit')).toThrow(CapabilityError);
    expect(() => requires(undefined, 'timeLimit')).toThrow(CapabilityError);
  });

  it('rejects unknown capability names as a programming error', () => {
    expect(() => requires(node(caps), 'teleport')).toThrow(TypeError);
  });
});

describe('CapabilityGuard.supports', () => {
  const caps = buildCapabilitySet({ timeLimit: true, dataCap: 'router' });

  it('is the non-throwing version', () => {
    expect(supports(node(caps), 'timeLimit')).toBe(true);
    expect(supports(node(caps), 'forceDisconnect')).toBe(false);
    expect(supports(node(caps), 'dataCap', ['router'])).toBe(true);
    expect(supports(node(caps), 'dataCap', ['accounting-fallback'])).toBe(false);
    expect(supports({}, 'timeLimit')).toBe(false);
    expect(supports(node(caps), 'nope')).toBe(false);
  });
});
