import { describe, expect, it } from 'vitest';
import { parseRouterHeartbeatBody } from '../../src/utils/routerHeartbeat.js';

describe('parseRouterHeartbeatBody', () => {
  it('returns null for empty body', () => {
    expect(parseRouterHeartbeatBody(null)).toBeNull();
    expect(parseRouterHeartbeatBody('')).toBeNull();
    expect(parseRouterHeartbeatBody('   ')).toBeNull();
  });

  it('parses comma-separated key=value pairs', () => {
    const snap = parseRouterHeartbeatBody('cpu=42,memPct=55,uptime=1d2h');
    expect(snap).toMatchObject({
      cpuLoad: 42,
      freeMemPct: 55,
      uptime: '1d2h',
    });
  });

  it('parses JSON', () => {
    const snap = parseRouterHeartbeatBody('{"cpu":10,"memPct":80}');
    expect(snap).toMatchObject({ cpuLoad: 10, freeMemPct: 80 });
  });

  it('clamps cpu and mem to 0-100', () => {
    const snap = parseRouterHeartbeatBody('cpu=150,memPct=-5');
    expect(snap.cpuLoad).toBe(100);
    expect(snap.freeMemPct).toBe(0);
  });
});