import { createAdapterRegistry } from './registry.js';
import { ADAPTER_IDS } from './types.js';
import { MikrotikAdapter } from './mikrotik/MikrotikAdapter.js';
import { OpenNdsAdapter } from './opennds/OpenNdsAdapter.js';
import { RadiusGenericAdapter } from './radius-generic/RadiusGenericAdapter.js';

/**
 * Process-wide registry. Nodes without an adapter type resolve to `mikrotik`.
 */
export const adapterRegistry = createAdapterRegistry();

adapterRegistry.register(ADAPTER_IDS.MIKROTIK, () => new MikrotikAdapter());
adapterRegistry.register(ADAPTER_IDS.OPENNDS, () => new OpenNdsAdapter());
adapterRegistry.register(ADAPTER_IDS.RADIUS_GENERIC, () => new RadiusGenericAdapter());

export function getAdapter(adapterType) {
  return adapterRegistry.get(adapterType);
}
