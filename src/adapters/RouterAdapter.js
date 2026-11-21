import { unsupported } from './types.js';

/**
 * Base class for router adapters. Subclasses implement what their router can do and leave the rest
 * to the defaults, which answer "unsupported" instead of throwing.
 *
 * Adapters translate decisions into router actions. They never decide whether a user may connect.
 */
export class RouterAdapter {
  /** @returns {import('./types.js').AdapterDescriptor} */
  describe() {
    throw new Error(`${this.constructor.name} must implement describe()`);
  }

  /**
   * @param {string} [_profile] Vendor profile id
   * @returns {import('./capabilities.js').CapabilitySet}
   */
  capabilities(_profile) {
    throw new Error(`${this.constructor.name} must implement capabilities()`);
  }

  /**
   * Attributes or instructions for authorizing a session.
   * @param {import('./types.js').Session} _session
   * @param {import('./types.js').Plan} _plan
   * @returns {import('./types.js').AuthReply}
   */
  buildAuthReply(_session, _plan) {
    throw new Error(`${this.constructor.name} must implement buildAuthReply()`);
  }

  /**
   * @param {import('./types.js').Session} _session
   * @param {import('./types.js').Limits} _limits
   * @returns {Promise<import('./types.js').AdapterResult>}
   */
  async authorize(_session, _limits) {
    return unsupported('authorize is not implemented by this adapter');
  }

  /**
   * Force-disconnect a live session. Returns "unsupported" when the capability is false.
   * @param {import('./types.js').Session} _session
   * @returns {Promise<import('./types.js').AdapterResult>}
   */
  async revoke(_session) {
    return unsupported('forceDisconnect is not supported by this adapter');
  }

  /**
   * Change limits on a live session. Returns "unsupported" when the capability is false.
   * @param {import('./types.js').Session} _session
   * @param {import('./types.js').Limits} _limits
   * @returns {Promise<import('./types.js').AdapterResult>}
   */
  async updateLimits(_session, _limits) {
    return unsupported('liveLimitChange is not supported by this adapter');
  }

  /**
   * Convert a raw accounting event into a canonical usage record.
   * @param {unknown} _rawEvent
   * @returns {import('./types.js').UsageRecord}
   */
  normalizeUsage(_rawEvent) {
    throw new Error(`${this.constructor.name} must implement normalizeUsage()`);
  }

  /**
   * Setup guide and config templates for a node.
   * @param {object} _node
   * @returns {import('./types.js').ConfigArtifacts}
   */
  provisionNodeConfig(_node) {
    throw new Error(`${this.constructor.name} must implement provisionNodeConfig()`);
  }
}
