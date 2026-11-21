import { ADAPTER_IDS, RESERVED_ADAPTER_IDS } from './types.js';

export class AdapterNotImplementedError extends Error {
  constructor(adapterType, reason) {
    super(reason || `Router adapter "${adapterType}" is not implemented`);
    this.name = 'AdapterNotImplementedError';
    this.code = 'ADAPTER_NOT_IMPLEMENTED';
    this.adapterType = adapterType;
  }
}

export class AdapterNotFoundError extends Error {
  constructor(adapterType) {
    super(`Unknown router adapter "${adapterType}"`);
    this.name = 'AdapterNotFoundError';
    this.code = 'ADAPTER_NOT_FOUND';
    this.adapterType = adapterType;
  }
}

/**
 * Registry of router adapters keyed by `adapter_type`.
 * Nodes without an adapter type default to "mikrotik".
 */
export class AdapterRegistry {
  constructor({ defaultAdapterType = ADAPTER_IDS.MIKROTIK } = {}) {
    this.defaultAdapterType = defaultAdapterType;
    /** @type {Map<string, () => import('./RouterAdapter.js').RouterAdapter>} */
    this.factories = new Map();
    /** @type {Map<string, import('./RouterAdapter.js').RouterAdapter>} */
    this.instances = new Map();
    this.knownIds = new Set([
      ADAPTER_IDS.MIKROTIK,
      ADAPTER_IDS.RADIUS_GENERIC,
      ADAPTER_IDS.OPENNDS,
      ...RESERVED_ADAPTER_IDS,
    ]);
  }

  /**
   * @param {string} adapterType
   * @param {() => import('./RouterAdapter.js').RouterAdapter} factory
   */
  register(adapterType, factory) {
    if (RESERVED_ADAPTER_IDS.includes(adapterType)) {
      throw new AdapterNotImplementedError(adapterType, `Adapter id "${adapterType}" is reserved`);
    }
    if (!this.knownIds.has(adapterType)) {
      throw new AdapterNotFoundError(adapterType);
    }
    if (typeof factory !== 'function') {
      throw new TypeError('Adapter factory must be a function');
    }
    this.factories.set(adapterType, factory);
    this.instances.delete(adapterType);
  }

  /** True when the id is a known adapter id (implemented or not). */
  isKnown(adapterType) {
    return this.knownIds.has(adapterType);
  }

  /** True when an implementation is registered and usable. */
  isAvailable(adapterType) {
    return this.factories.has(adapterType);
  }

  /** Adapter ids that can be selected for a new node. */
  listAvailable() {
    return [...this.factories.keys()];
  }

  /** @param {string|null|undefined} adapterType */
  resolveType(adapterType) {
    return adapterType || this.defaultAdapterType;
  }

  /**
   * @param {string|null|undefined} adapterType
   * @returns {import('./RouterAdapter.js').RouterAdapter}
   */
  get(adapterType) {
    const id = this.resolveType(adapterType);
    if (RESERVED_ADAPTER_IDS.includes(id)) {
      throw new AdapterNotImplementedError(id);
    }
    if (!this.knownIds.has(id)) {
      throw new AdapterNotFoundError(id);
    }
    const factory = this.factories.get(id);
    if (!factory) {
      throw new AdapterNotImplementedError(id);
    }
    if (!this.instances.has(id)) {
      this.instances.set(id, factory());
    }
    return this.instances.get(id);
  }

  /** Adapter for a node row. Nodes without an adapterType use the default (mikrotik). */
  forNode(node) {
    return this.get(node?.adapterType);
  }
}

export function createAdapterRegistry(options) {
  return new AdapterRegistry(options);
}
