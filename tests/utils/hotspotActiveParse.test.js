import { describe, expect, it } from 'vitest';
import { parseHotspotActiveBody } from '../../src/utils/hotspotActiveParse.js';

describe('parseHotspotActiveBody', () => {
  it('parses legacy user,mac rows', () => {
    expect(parseHotspotActiveBody('alice,AA:BB:CC:DD:EE:01;')).toEqual([
      { username: 'alice', mac: 'AA:BB:CC:DD:EE:01' },
    ]);
  });

  it('parses v2 rows with byte counters', () => {
    expect(parseHotspotActiveBody('bob,11:11:11:11:11:11,1000,2000,3600;')).toEqual([
      {
        username: 'bob',
        mac: '11:11:11:11:11:11',
        bytesIn: 1000,
        bytesOut: 2000,
        uptimeSec: 3600,
      },
    ]);
  });
});