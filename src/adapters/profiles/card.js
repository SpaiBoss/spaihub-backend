import { CAPABILITY_KEYS } from '../capabilities.js';
import {
  SELLING_CAPABILITIES,
  effectiveVerification,
  isCapabilitySellable,
  isFlagEnabled,
} from './sellable.js';

/**
 * Presentation-neutral capability card: one row per flag with a state the UI can translate.
 * It never contains router brand checks. Everything comes from the capability set.
 *
 * state: 'on' | 'off' | 'soft' (works, but not a hard guarantee) | 'approximate'
 */

function rowState(key, value, presentationHints = {}) {
  if (!isFlagEnabled({ [key]: value }, key)) return 'off';
  if (presentationHints[key] === 'approximate') return 'approximate';
  if (key === 'perUserSpeed' && value === 'threshold') return 'soft';
  if (key === 'dataCap' && value === 'accounting-fallback') return 'approximate';
  return 'on';
}

/**
 * @param {{ capabilities: object, flagVerification?: object, futureCapabilities?: object, presentationHints?: object }} source
 */
export function buildCapabilityCard({
  capabilities,
  flagVerification = {},
  futureCapabilities = {},
  presentationHints = {},
}) {
  const rows = CAPABILITY_KEYS.filter((key) => key !== 'verification').map((key) => {
    const value = capabilities[key];
    const state = rowState(key, value, presentationHints);
    const selling = SELLING_CAPABILITIES.includes(key);
    return {
      key,
      value,
      state,
      verification: effectiveVerification(capabilities, flagVerification, key),
      // `sellable` only applies to flags that gate packages. Others report whether they are on.
      sellable: selling ? isCapabilitySellable(capabilities, flagVerification, key) : state !== 'off',
      selling,
    };
  });

  return {
    verification: capabilities.verification,
    unverified: capabilities.verification === 'unverified',
    rows,
    planned: Object.keys(futureCapabilities),
  };
}
