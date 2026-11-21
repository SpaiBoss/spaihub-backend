import { describe, it, expect } from 'vitest';
import {
  AdapterRegistry,
  AdapterNotFoundError,
  AdapterNotImplementedError,
  createAdapterRegistry,
} from '../../src/adapters/registry.js';
import { RouterAdapter } from '../../src/adapters/RouterAdapter.js';
import { ADAPTER_IDS, ok, unsupported, failed } from '../../src/adapters/types.js';

class FakeAdapter extends RouterAdapter {
  constructor(id) {
    super();
    this.id = id;
  }
  describe() {
    return { id: this.id, displayName: this.id, vendorProfiles: [] };
  }
}

describe('adapter registry', () => {
  it('knows the spec ids and nothing is registered yet', () => {
    const registry = createAdapterRegistry();
    for (const id of ['mikrotik', 'radius-generic', 'opennds', 'unifi']) {
      expect(registry.isKnown(id)).toBe(true);
    }
    expect(registry.listAvailable()).toEqual([]);
  });

  it('registers and resolves adapters, caching the instance', () => {
    const registry = new AdapterRegistry();
    let created = 0;
    registry.register(ADAPTER_IDS.MIKROTIK, () => {
      created += 1;
      return new FakeAdapter('mikrotik');
    });
    const a = registry.get('mikrotik');
    const b = registry.get('mikrotik');
    expect(a).toBe(b);
    expect(created).toBe(1);
    expect(registry.listAvailable()).toEqual(['mikrotik']);
    expect(registry.isAvailable('mikrotik')).toBe(true);
    expect(registry.isAvailable('opennds')).toBe(false);
  });

  it('nodes without an adapter type default to mikrotik', () => {
    const registry = new AdapterRegistry();
    registry.register('mikrotik', () => new FakeAdapter('mikrotik'));
    expect(registry.get(undefined).id).toBe('mikrotik');
    expect(registry.get(null).id).toBe('mikrotik');
    expect(registry.forNode({}).id).toBe('mikrotik');
    expect(registry.forNode({ adapterType: null }).id).toBe('mikrotik');
    expect(registry.forNode(undefined).id).toBe('mikrotik');
  });

  it('unifi returns a clear not-implemented error', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.get('unifi')).toThrow(AdapterNotImplementedError);
    try {
      registry.get('unifi');
    } catch (err) {
      expect(err.code).toBe('ADAPTER_NOT_IMPLEMENTED');
      expect(err.message).toMatch(/not implemented/);
      expect(err.adapterType).toBe('unifi');
    }
  });

  it('cannot register the reserved unifi id', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.register('unifi', () => new FakeAdapter('unifi'))).toThrow(
      AdapterNotImplementedError
    );
  });

  it('a known id without an implementation is not implemented', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.get('opennds')).toThrow(AdapterNotImplementedError);
  });

  it('unknown ids are not found', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.get('tplink-magic')).toThrow(AdapterNotFoundError);
    expect(() => registry.register('tplink-magic', () => new FakeAdapter('x'))).toThrow(
      AdapterNotFoundError
    );
  });

  it('rejects a non-function factory', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.register('mikrotik', {})).toThrow(TypeError);
  });

  it('re-registering replaces the cached instance', () => {
    const registry = new AdapterRegistry();
    registry.register('opennds', () => new FakeAdapter('first'));
    expect(registry.get('opennds').id).toBe('first');
    registry.register('opennds', () => new FakeAdapter('second'));
    expect(registry.get('opennds').id).toBe('second');
  });
});

describe('RouterAdapter base class', () => {
  const adapter = new FakeAdapter('fake');
  const session = { id: 's1', nodeId: 'n1', username: 'u' };

  it('revoke and updateLimits answer unsupported instead of throwing', async () => {
    expect(await adapter.revoke(session)).toEqual({
      ok: false,
      code: 'unsupported',
      reason: 'forceDisconnect is not supported by this adapter',
    });
    expect((await adapter.updateLimits(session, {})).code).toBe('unsupported');
    expect((await adapter.authorize(session, {})).code).toBe('unsupported');
  });

  it('required methods throw until implemented', () => {
    expect(() => adapter.capabilities()).toThrow(/must implement capabilities/);
    expect(() => adapter.buildAuthReply(session, {})).toThrow(/must implement buildAuthReply/);
    expect(() => adapter.normalizeUsage({})).toThrow(/must implement normalizeUsage/);
    expect(() => adapter.provisionNodeConfig({})).toThrow(/must implement provisionNodeConfig/);
    expect(() => new RouterAdapter().describe()).toThrow(/must implement describe/);
  });

  it('result helpers', () => {
    expect(ok({ a: 1 })).toEqual({ ok: true, a: 1 });
    expect(unsupported('x')).toEqual({ ok: false, code: 'unsupported', reason: 'x' });
    expect(failed('y')).toEqual({ ok: false, code: 'error', reason: 'y' });
  });
});
