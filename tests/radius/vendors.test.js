import { describe, it, expect } from 'vitest';
import {
  buildAcceptAttributes,
  buildPfSense,
  buildOpnSense,
  buildOmada,
  buildGeneric,
} from '../../src/radius/vendors.js';

describe('vendor attribute builders', () => {
  const limits = {
    sessionTimeout: 300,
    idleTimeout: 600,
    upKbps: 8000,
    downKbps: 24000,
    interimInterval: 60,
  };

  it('pfSense includes Session-Timeout and WISPr bandwidth in bps', () => {
    expect(buildPfSense(limits)).toEqual({
      'Session-Timeout': 300,
      'WISPr-Bandwidth-Max-Down': 24_000_000,
      'WISPr-Bandwidth-Max-Up': 8_000_000,
      'Acct-Interim-Interval': 60,
    });
  });

  it('OPNsense is Session-Timeout only', () => {
    expect(buildOpnSense(limits)).toEqual({ 'Session-Timeout': 300 });
  });

  it('Omada is Session-Timeout (+ interim), no WISPr', () => {
    expect(buildOmada(limits)).toEqual({
      'Session-Timeout': 300,
      'Acct-Interim-Interval': 60,
    });
    expect(buildOmada(limits)['WISPr-Bandwidth-Max-Down']).toBeUndefined();
  });

  it('generic includes idle timeout', () => {
    expect(buildGeneric(limits)).toMatchObject({
      'Session-Timeout': 300,
      'Idle-Timeout': 600,
      'Acct-Interim-Interval': 60,
    });
  });

  it('buildAcceptAttributes dispatches by profile id', () => {
    expect(buildAcceptAttributes('pfsense', limits)['WISPr-Bandwidth-Max-Up']).toBe(8_000_000);
    expect(buildAcceptAttributes('opnsense', limits)['WISPr-Bandwidth-Max-Up']).toBeUndefined();
    expect(buildAcceptAttributes('omada', limits)['Session-Timeout']).toBe(300);
    expect(buildAcceptAttributes('radius-generic-basic', limits)['Idle-Timeout']).toBe(600);
  });

  it('never returns a zero Session-Timeout', () => {
    expect(buildOmada({ sessionTimeout: 0 })['Session-Timeout']).toBe(1);
  });
});
