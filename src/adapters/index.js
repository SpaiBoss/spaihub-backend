/**
 * Router adapter layer (additive). Production code paths do not use this yet.
 */
export * from './types.js';
export * from './capabilities.js';
export { RouterAdapter } from './RouterAdapter.js';
export {
  AdapterRegistry,
  AdapterNotFoundError,
  AdapterNotImplementedError,
  createAdapterRegistry,
} from './registry.js';
export { requires, supports, CapabilityError } from './guard.js';
