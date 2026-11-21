import { describe, it, expect, afterEach } from 'vitest';
import {
  mbPerSecToMikrotikMbit,
  getPlatformDownloadSpeedMbPerSec,
  buildMikrotikRateLimit,
} from '../../src/utils/rateLimit.js';
import {
  normalizeMaxSharedDevices,
  resolveMacCookieMinutes,
  resolvePackageAccessLimits,
  normalizePackageDataCap,
} from '../../src/utils/packageAccess.js';
import {
  generateHotspotPin,
  normalizeHotspotUsername,
  escapeRouterOsString,
} from '../../src/utils/hotspotCredentials.js';
import { parseChrConfig, parseDeploymentType, DEFAULT_CHR_CONFIG } from '../../src/utils/chrConfig.js';

const ORIGINAL_DL = process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC;
afterEach(() => {
  if (ORIGINAL_DL === undefined) delete process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC;
  else process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = ORIGINAL_DL;
});

describe('rate limit helpers', () => {
  it('mbPerSec to mbit', () => {
    expect(mbPerSecToMikrotikMbit(1)).toBe('8');
    expect(mbPerSecToMikrotikMbit(2.5)).toBe('20');
    expect(mbPerSecToMikrotikMbit(0)).toBe('0');
    expect(mbPerSecToMikrotikMbit(-1)).toBe('0');
    expect(mbPerSecToMikrotikMbit('abc')).toBe('0');
  });

  it('platform download speed from env', () => {
    process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = '5';
    expect(getPlatformDownloadSpeedMbPerSec()).toBe(5);
    process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = '0';
    expect(getPlatformDownloadSpeedMbPerSec()).toBeNull();
    process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = '500';
    expect(getPlatformDownloadSpeedMbPerSec()).toBe(100);
    process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = 'junk';
    expect(getPlatformDownloadSpeedMbPerSec()).toBeNull();
    delete process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC;
    expect(getPlatformDownloadSpeedMbPerSec()).toBe(3);
  });

  it('buildMikrotikRateLimit', () => {
    expect(buildMikrotikRateLimit(1, null)).toBe('8M/24M');
    expect(buildMikrotikRateLimit(2, 5)).toBe('16M/40M');
    expect(buildMikrotikRateLimit(undefined, null)).toBe('8M/24M');
    process.env.HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC = '0';
    expect(buildMikrotikRateLimit(1, null)).toBe('8M/0');
  });
});

describe('package access limits', () => {
  it('normalizeMaxSharedDevices', () => {
    expect(normalizeMaxSharedDevices(undefined)).toBe(1);
    expect(normalizeMaxSharedDevices(0)).toBe(1);
    expect(normalizeMaxSharedDevices(3.4)).toBe(3);
    expect(normalizeMaxSharedDevices(99)).toBe(20);
  });

  it('resolveMacCookieMinutes', () => {
    expect(resolveMacCookieMinutes(0)).toBe(60);
    expect(resolveMacCookieMinutes(5)).toBe(15);
    expect(resolveMacCookieMinutes(90)).toBe(90);
    expect(resolveMacCookieMinutes(100000)).toBe(1440);
  });

  it('time package, unlimited', () => {
    expect(
      resolvePackageAccessLimits({ type: 'TIME_BASED', durationMinutes: 60, uploadSpeedMbPerSec: 1, maxSharedDevices: 1 })
    ).toMatchInlineSnapshot(`
      {
        "applyByteLimit": false,
        "dataCapMb": null,
        "downloadSpeedMbPerSec": 3,
        "macCookieMinutes": 60,
        "packageType": "TIME_BASED",
        "sessionMinutes": 60,
        "sharedUsers": 1,
        "uploadSpeedMbPerSec": 1,
      }
    `);
  });

  it('time package with fair-use cap', () => {
    const r = resolvePackageAccessLimits({ type: 'TIME_BASED', durationMinutes: 120, dataCapMb: 2048, maxSharedDevices: 2 });
    expect(r.applyByteLimit).toBe(true);
    expect(r.dataCapMb).toBe(2048);
    expect(r.sharedUsers).toBe(2);
    expect(r.macCookieMinutes).toBe(120);
  });

  it('data package', () => {
    const r = resolvePackageAccessLimits({ type: 'DATA_BASED', durationMinutes: 1440, dataCapMb: 1000, uploadSpeedMbPerSec: 2 });
    expect(r.applyByteLimit).toBe(true);
    expect(r.packageType).toBe('DATA_BASED');
    expect(r.uploadSpeedMbPerSec).toBe(2);
  });

  it('data package without a cap does not apply a byte limit', () => {
    expect(resolvePackageAccessLimits({ type: 'DATA_BASED', durationMinutes: 60, dataCapMb: null }).applyByteLimit).toBe(false);
  });

  it('defaults type to TIME_BASED and upload to 1', () => {
    const r = resolvePackageAccessLimits({ durationMinutes: 30 });
    expect(r.packageType).toBe('TIME_BASED');
    expect(r.uploadSpeedMbPerSec).toBe(1);
  });

  it('normalizePackageDataCap', () => {
    expect(normalizePackageDataCap('DATA_BASED', 500)).toBe(500);
    expect(normalizePackageDataCap('DATA_BASED', 0)).toBeNull();
    expect(normalizePackageDataCap('TIME_BASED', '')).toBeNull();
    expect(normalizePackageDataCap('TIME_BASED', false)).toBeNull();
    expect(normalizePackageDataCap('TIME_BASED', 2048)).toBe(2048);
    expect(normalizePackageDataCap('TIME_BASED', -5)).toBeNull();
  });
});

describe('hotspot credentials', () => {
  it('username is the last 9 digits of the phone', () => {
    expect(normalizeHotspotUsername('+237677123456')).toBe('677123456');
    expect(normalizeHotspotUsername('677123456')).toBe('677123456');
    expect(normalizeHotspotUsername('12345')).toBeNull();
    expect(normalizeHotspotUsername(null)).toBeNull();
    expect(normalizeHotspotUsername(677123456)).toBeNull();
  });

  it('pin is six digits', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateHotspotPin()).toMatch(/^\d{6}$/);
    }
  });

  it('escapes RouterOS strings', () => {
    expect(escapeRouterOsString('a"b\\c')).toBe('a\\"b\\\\c');
  });
});

describe('chr config parsing', () => {
  it('defaults', () => {
    expect(parseChrConfig(undefined)).toEqual({ data: DEFAULT_CHR_CONFIG });
    expect(parseChrConfig(null)).toEqual({ data: DEFAULT_CHR_CONFIG });
  });

  it('rejects bad values', () => {
    expect(parseChrConfig('x')).toEqual({ error: 'Invalid CHR configuration' });
    expect(parseChrConfig([])).toEqual({ error: 'Invalid CHR configuration' });
    expect(parseChrConfig({ wanInterface: 'bad name' })).toEqual({ error: 'Invalid WAN interface name' });
    expect(parseChrConfig({ localNetwork: 'nope' }).error).toMatch(/Invalid local network/);
    expect(parseChrConfig({ gatewayIp: '1.2.3' }).error).toBe('Invalid gateway IP');
    expect(parseChrConfig({ dhcpPool: 'a-b' }).error).toMatch(/Invalid DHCP pool/);
  });

  it('deployment type', () => {
    expect(parseDeploymentType(undefined)).toEqual({ data: 'PHYSICAL' });
    expect(parseDeploymentType('PHYSICAL')).toEqual({ data: 'PHYSICAL' });
    expect(parseDeploymentType('CHR')).toEqual({ data: 'CHR' });
    expect(parseDeploymentType('OPENNDS')).toEqual({ error: 'deploymentType must be PHYSICAL or CHR' });
  });
});
