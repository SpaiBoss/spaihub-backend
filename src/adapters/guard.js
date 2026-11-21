import { CAPABILITY_KEYS } from './capabilities.js';

export class CapabilityError extends Error {
  /**
   * @param {{ capability: string, required: unknown[], actual: unknown, nodeId?: string|null }} detail
   */
  constructor({ capability, required, actual, nodeId = null }) {
    super(
      `Capability "${capability}" is ${JSON.stringify(actual)}; this action needs one of ${JSON.stringify(required)}`
    );
    this.name = 'CapabilityError';
    this.code = 'CAPABILITY_MISSING';
    this.statusCode = 422;
    this.capability = capability;
    this.required = required;
    this.actual = actual;
    this.nodeId = nodeId;
  }
}

function readCapabilities(node) {
  const caps = node?.capabilities;
  if (!caps || typeof caps !== 'object') return null;
  return caps;
}

/**
 * Non-throwing check. For boolean flags, `allowed` defaults to [true].
 * @param {{ capabilities?: object }} node
 * @param {string} capability
 * @param {unknown[]} [allowed]
 */
export function supports(node, capability, allowed = [true]) {
  if (!CAPABILITY_KEYS.includes(capability)) return false;
  const caps = readCapabilities(node);
  if (!caps) return false;
  return allowed.includes(caps[capability]);
}

/**
 * Throws CapabilityError unless the node's capability is one of the allowed values.
 *
 * @example requires(node, 'dataCap', ['router', 'accounting-fallback'])
 * @example requires(node, 'forceDisconnect')
 */
export function requires(node, capability, allowed = [true]) {
  if (!CAPABILITY_KEYS.includes(capability)) {
    throw new TypeError(`Unknown capability "${capability}"`);
  }
  const caps = readCapabilities(node);
  const actual = caps ? caps[capability] : undefined;
  if (!caps || !allowed.includes(actual)) {
    throw new CapabilityError({
      capability,
      required: allowed,
      actual: actual === undefined ? null : actual,
      nodeId: node?.id ?? null,
    });
  }
  return true;
}
