import { describe, it, expect } from 'vitest';
import {
  commandToRouterOs,
  buildCommandsRouterOs,
} from '../../src/services/mikrotikScripts.js';

/**
 * Characterization tests: these pin the RouterOS text that live MikroTik nodes import.
 * If a snapshot changes, live routers change. Do not update snapshots to make a refactor pass.
 */

function grant(payload, id = 'cmd-1') {
  return { id, type: 'GRANT_ACCESS', payload };
}

const basePayload = {
  username: '677123456',
  password: '123456',
  sessionMinutes: 60,
  packageType: 'TIME_BASED',
  dataCapMb: null,
  uploadSpeedMbPerSec: 1,
  downloadSpeedMbPerSec: null,
  sharedUsers: 1,
  macCookieMinutes: 60,
  macAddress: null,
};

describe('commandToRouterOs GRANT_ACCESS', () => {
  it('time package, single device, no mac', () => {
    expect(commandToRouterOs(grant(basePayload))).toMatchSnapshot();
  });

  it('time package, single device, mac bound', () => {
    const out = commandToRouterOs(grant({ ...basePayload, macAddress: 'AA:BB:CC:DD:EE:FF' }));
    expect(out).toMatchSnapshot();
    expect(out).toContain('mac-address="AA:BB:CC:DD:EE:FF"');
  });

  it('shared package never binds the mac', () => {
    const out = commandToRouterOs(
      grant({ ...basePayload, sharedUsers: 3, macAddress: 'AA:BB:CC:DD:EE:FF' })
    );
    expect(out).toMatchSnapshot();
    expect(out).not.toContain('mac-address="AA:BB');
    expect(out).toContain('shared-users=3');
  });

  it('data package carries limit-bytes-total', () => {
    const out = commandToRouterOs(
      grant({ ...basePayload, packageType: 'DATA_BASED', dataCapMb: 500, sessionMinutes: 1440 })
    );
    expect(out).toMatchSnapshot();
    expect(out).toContain(`limit-bytes-total=${500 * 1024 * 1024}`);
    expect(out).toContain('limit-uptime=1d');
  });

  it('time package with optional fair-use cap carries limit-bytes-total', () => {
    const out = commandToRouterOs(grant({ ...basePayload, dataCapMb: 2048 }));
    expect(out).toContain(`limit-bytes-total=${2048 * 1024 * 1024}`);
  });

  it('time package without cap has no limit-bytes-total', () => {
    expect(commandToRouterOs(grant(basePayload))).not.toContain('limit-bytes-total');
  });

  it('legacy command without packageType only caps when dataCapMb is set', () => {
    const { packageType: _ignored, ...legacy } = basePayload;
    expect(commandToRouterOs(grant(legacy))).not.toContain('limit-bytes-total');
    expect(commandToRouterOs(grant({ ...legacy, dataCapMb: 10 }))).toContain(
      `limit-bytes-total=${10 * 1024 * 1024}`
    );
  });

  it('data package with no cap has no byte limit', () => {
    expect(
      commandToRouterOs(grant({ ...basePayload, packageType: 'DATA_BASED', dataCapMb: null }))
    ).not.toContain('limit-bytes-total');
  });

  it.each([
    [30, '30m'],
    [60, '1h'],
    [90, '90m'],
    [120, '2h'],
    [1440, '1d'],
    [2880, '2d'],
    [1500, '25h'],
  ])('formats %i minutes as limit-uptime=%s', (minutes, expected) => {
    const out = commandToRouterOs(grant({ ...basePayload, sessionMinutes: minutes }));
    expect(out).toContain(`limit-uptime=${expected}`);
  });

  it('falls back to 60m when sessionMinutes is missing', () => {
    expect(commandToRouterOs(grant({ ...basePayload, sessionMinutes: undefined }))).toContain(
      'limit-uptime=1h'
    );
  });

  it.each([
    [1, '15m'],
    [30, '30m'],
    [60, '1h'],
    [5000, '1d'],
  ])('clamps mac cookie minutes %i to %s', (cookie, expected) => {
    const out = commandToRouterOs(grant({ ...basePayload, macCookieMinutes: cookie }));
    expect(out).toContain(`mac-cookie-timeout=${expected}`);
  });

  it('profile name encodes shared users and cookie minutes', () => {
    const out = commandToRouterOs(grant({ ...basePayload, sharedUsers: 2, macCookieMinutes: 45 }));
    expect(out).toContain(':local profile "spaihub-s2-c45"');
  });

  it('rate limit uses package upload and platform download', () => {
    const out = commandToRouterOs(grant({ ...basePayload, uploadSpeedMbPerSec: 2 }));
    expect(out).toContain('rate-limit="16M/24M"');
  });

  it('rate limit honors an explicit download speed', () => {
    const out = commandToRouterOs(
      grant({ ...basePayload, uploadSpeedMbPerSec: 1, downloadSpeedMbPerSec: 5 })
    );
    expect(out).toContain('rate-limit="8M/40M"');
  });

  it('escapes quotes and backslashes in credentials', () => {
    const out = commandToRouterOs(grant({ ...basePayload, username: 'a"b', password: 'p\\q"' }));
    expect(out).toContain(':local username "a\\"b"');
    expect(out).toContain(':local password "p\\\\q\\""');
  });

  it('reports a missing password', () => {
    expect(commandToRouterOs(grant({ ...basePayload, password: undefined }))).toBe(
      '# SpaiHub: missing password for command cmd-1'
    );
  });

  it('reports a missing username', () => {
    expect(commandToRouterOs(grant({ ...basePayload, username: undefined }))).toBe(
      '# SpaiHub: missing username for command cmd-1'
    );
  });
});

describe('commandToRouterOs KICK_USER', () => {
  it('without mac', () => {
    expect(
      commandToRouterOs({ id: 'k1', type: 'KICK_USER', payload: { username: '677123456' } })
    ).toMatchSnapshot();
  });

  it('with mac', () => {
    const out = commandToRouterOs({
      id: 'k2',
      type: 'KICK_USER',
      payload: { username: '677123456', macAddress: 'AA:BB:CC:DD:EE:FF' },
    });
    expect(out).toMatchSnapshot();
    expect(out).toContain('/ip hotspot active remove [find mac-address="AA:BB:CC:DD:EE:FF"]');
  });
});

describe('commandToRouterOs REBIND_MAC', () => {
  it('rebinds', () => {
    expect(
      commandToRouterOs({
        id: 'r1',
        type: 'REBIND_MAC',
        payload: { username: '677123456', macAddress: 'AA:BB:CC:DD:EE:01' },
      })
    ).toMatchSnapshot();
  });

  it('reports a missing mac', () => {
    expect(
      commandToRouterOs({ id: 'r2', type: 'REBIND_MAC', payload: { username: '677123456' } })
    ).toBe('# SpaiHub REBIND_MAC r2: missing macAddress');
  });
});

describe('commandToRouterOs UPDATE_ACCESS_POLICY', () => {
  it('only removes legacy anti-tether rules, never installs them', () => {
    const out = commandToRouterOs({
      id: 'p1',
      type: 'UPDATE_ACCESS_POLICY',
      payload: { enableAntiTethering: false },
    });
    expect(out).toMatchSnapshot();
    expect(out).toContain('/ip firewall mangle remove [find comment~"spaihub-anti-tether"]');
    expect(out).toContain('/ip firewall filter remove [find comment~"spaihub-anti-tether"]');
    // The only mention of TTL is the explanatory comment on the removal.
    expect(out).not.toMatch(/new-ttl|ttl-set|ttl=equal|action=drop|mangle add|filter add/i);
    expect(out.split('\n').filter((line) => !line.startsWith('#'))).toEqual([
      '/ip firewall mangle remove [find comment~"spaihub-anti-tether"]',
      '/ip firewall filter remove [find comment~"spaihub-anti-tether"]',
    ]);
  });

  it('ignores enableAntiTethering=true (anti-tether stays off)', () => {
    const on = commandToRouterOs({
      id: 'p1',
      type: 'UPDATE_ACCESS_POLICY',
      payload: { enableAntiTethering: true },
    });
    const off = commandToRouterOs({
      id: 'p1',
      type: 'UPDATE_ACCESS_POLICY',
      payload: { enableAntiTethering: false },
    });
    expect(on).toBe(off);
  });
});

describe('commandToRouterOs misc', () => {
  it('unsupported type with a username and password', () => {
    expect(
      commandToRouterOs({
        id: 'x1',
        type: 'SOMETHING_ELSE',
        payload: { username: 'u', password: 'p' },
      })
    ).toBe('# SpaiHub: unsupported command type SOMETHING_ELSE');
  });
});

describe('buildCommandsRouterOs', () => {
  it('empty queue', () => {
    expect(buildCommandsRouterOs([])).toBe('# SpaiHub: no pending commands');
  });

  it('joins commands with a blank line', () => {
    const out = buildCommandsRouterOs([
      { id: 'a', type: 'KICK_USER', payload: { username: 'u1' } },
      { id: 'b', type: 'KICK_USER', payload: { username: 'u2' } },
    ]);
    expect(out).toMatchSnapshot();
    expect(out.split('\n\n')).toHaveLength(2);
  });
});
