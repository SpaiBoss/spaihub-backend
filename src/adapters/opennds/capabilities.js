import { getProfile } from '../profiles/index.js';

/** Same set as the opennds capability profile (source of truth is the profile). */
export const OPENNDS_CAPABILITIES = getProfile('opennds').capabilities;
