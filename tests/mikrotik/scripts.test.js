import { describe, it, expect } from 'vitest';
import {
  buildConnectionScript,
  buildHotspotSetupScript,
  buildChrHotspotSetupScript,
  buildHotspotSetupScriptCreate,
  buildPhysicalGuestHotspotBootstrapScript,
  buildChrBootstrapScript,
  buildMikrotikLoginHtml,
  buildMikrotikLoginHtmlUrl,
  buildMikrotikStatusHtmlUrl,
  buildPortalUrl,
  buildPreviewPortalUrl,
  buildRouterSetup,
  buildBackupAndPreflight,
  normalizePhysicalSetupOptions,
} from '../../src/services/mikrotikScripts.js';
import { DEFAULT_CHR_CONFIG } from '../../src/utils/chrConfig.js';

const TOKEN = '11111111-2222-3333-4444-555555555555';

describe('connection script (heartbeat, commands, hotspot-active)', () => {
  const script = buildConnectionScript(TOKEN);

  it('matches the golden script', () => {
    expect(script).toMatchSnapshot();
  });

  it('only makes outbound calls to the API with the router token header', () => {
    expect(script).toContain('https://api.spaihub.test/api/router/heartbeat');
    expect(script).toContain('https://api.spaihub.test/api/router/commands');
    expect(script).toContain('https://api.spaihub.test/api/router/commands/ack');
    expect(script).toContain('https://api.spaihub.test/api/router/hotspot-active');
    expect(script).toContain('X-Router-Token');
  });

  it('keeps the scheduler intervals', () => {
    expect(script).toContain('/system scheduler add name=spaihub-heartbeat interval=1m');
    expect(script).toContain('/system scheduler add name=spaihub-commands interval=15s');
    expect(script).toContain('/system scheduler add name=spaihub-hotspot-active interval=2m');
    expect(script).toContain('SpaiHub OK: schedulers installed');
    expect(script).toContain('policy=read,write,policy,test,password,sniff,sensitive,romon,dude,rest-api');
  });
});

describe('hotspot setup scripts', () => {
  it('path A (existing hotspot)', () => {
    expect(buildHotspotSetupScript(TOKEN)).toMatchSnapshot();
  });

  it('path A for a CHR enables all hotspot servers', () => {
    expect(buildHotspotSetupScript(TOKEN, {}, DEFAULT_CHR_CONFIG)).toContain(
      '/ip hotspot set $hsId disabled=no'
    );
  });

  it('path B (create guest hotspot)', () => {
    expect(
      buildHotspotSetupScriptCreate(TOKEN, { lanInterface: 'ether3', wanInterface: 'ether1' })
    ).toMatchSnapshot();
  });

  it('physical bootstrap', () => {
    expect(buildPhysicalGuestHotspotBootstrapScript()).toMatchSnapshot();
  });

  it('walled garden covers portal, api, campay and ocsp', () => {
    const out = buildHotspotSetupScript(TOKEN);
    expect(out).toContain('dst-host=portal.spaihub.test comment=spaihub-portal');
    expect(out).toContain('dst-host=api.spaihub.test comment=spaihub-api');
    expect(out).toContain('dst-host=www.campay.net');
    expect(out).toContain('dst-host=demo.campay.net');
    expect(out).toContain('dst-host=ocsp.letsencrypt.org');
  });

  it('sets http-pap login and downloads captive pages', () => {
    const out = buildHotspotSetupScript(TOKEN);
    expect(out).toContain('login-by=http-pap html-directory=hotspot use-radius=no');
    expect(out).toContain(`/portal/${TOKEN}/mikrotik-login.html`);
    expect(out).toContain(`/portal/${TOKEN}/mikrotik-status.html`);
    expect(out).toContain('spaihub-backup-before');
    expect(out).toContain('SpaiHub OK: login.html');
    expect(out).toContain('use-radius=no');
  });

  it('preflight runs export backup automatically', () => {
    expect(buildBackupAndPreflight({ autoExport: true })).toContain('/export file=spaihub-backup-before');
    expect(buildBackupAndPreflight({ autoExport: false })).not.toContain('/export file=spaihub-backup-before');
  });

  it('dedicated script wipes and recreates hotspot', () => {
    const script = buildHotspotSetupScriptCreate(TOKEN, { lanInterface: 'ether2', wanInterface: 'ether1' });
    expect(script).toContain('/ip hotspot remove [find]');
    expect(script).toContain('dedicated router (recommended)');
  });
});

describe('anti-tether is never installed by any script', () => {
  const all = [
    buildConnectionScript(TOKEN),
    buildHotspotSetupScript(TOKEN),
    buildHotspotSetupScriptCreate(TOKEN, {}),
    buildPhysicalGuestHotspotBootstrapScript(),
    buildChrBootstrapScript(),
  ];

  it('never adds mangle or ttl rules', () => {
    for (const script of all) {
      expect(script).not.toMatch(/ip firewall mangle add/i);
      expect(script).not.toMatch(/ip firewall filter add[^\n]*(ttl|spaihub-anti-tether)/i);
      expect(script).not.toMatch(/new-ttl|ttl-set|ttl=equal|ttl=lt|ttl=gt/i);
      expect(script).not.toMatch(/comment=spaihub-anti-tether/);
    }
  });

  it('setup scripts remove legacy anti-tether rules', () => {
    const setup = buildHotspotSetupScript(TOKEN);
    expect(setup).toContain('/ip firewall mangle remove [find comment~"spaihub-anti-tether"]');
    expect(setup).toContain('/ip firewall filter remove [find comment~"spaihub-anti-tether"]');
  });
});

describe('CHR bootstrap', () => {
  it('default config', () => {
    expect(buildChrBootstrapScript()).toMatchSnapshot();
  });

  it('escapes interface names', () => {
    const out = buildChrBootstrapScript({ ...DEFAULT_CHR_CONFIG, hotspotName: 'hs"x' });
    expect(out).toContain(':local hsName "hs\\"x"');
  });
});

describe('captive pages and urls', () => {
  it('login html redirects to the cloud portal with router macros', () => {
    const html = buildMikrotikLoginHtml(TOKEN);
    expect(html).toMatchSnapshot();
    expect(html).toContain(`https://portal.spaihub.test/portal/${TOKEN}`);
    expect(html).toContain('$(mac)');
    expect(html).toContain('$(link-login-only)');
  });

  it('urls', () => {
    expect(buildMikrotikLoginHtmlUrl(TOKEN)).toBe(
      `https://api.spaihub.test/portal/${TOKEN}/mikrotik-login.html`
    );
    expect(buildMikrotikStatusHtmlUrl(TOKEN)).toBe(
      `https://api.spaihub.test/portal/${TOKEN}/mikrotik-status.html`
    );
    expect(buildPreviewPortalUrl(TOKEN)).toBe(`https://portal.spaihub.test/portal/${TOKEN}`);
    expect(buildPortalUrl(TOKEN)).toBe(
      `https://portal.spaihub.test/portal/${TOKEN}?mac=$(mac)&link-login-only=$(link-login-only)&link-logout=$(link-logout)`
    );
    expect(buildPortalUrl(TOKEN, 'AA:BB')).toBe(
      `https://portal.spaihub.test/portal/${TOKEN}?mac=AA%3ABB`
    );
  });
});

describe('buildRouterSetup', () => {
  it('physical, dedicated router (default)', () => {
    const out = buildRouterSetup(TOKEN, {}, { deploymentType: 'PHYSICAL' });
    expect(out.scriptOrder).toEqual(['hotspot', 'connection']);
    expect(out.chrBootstrapScript).toBeNull();
    expect(out.physicalSetupMode).toBe('create');
    expect(out.hotspotSetupScript).toBe(out.hotspotSetupScriptCreate);
    expect(out).toMatchSnapshot();
  });

  it('physical, advanced (keep existing hotspot)', () => {
    const out = buildRouterSetup(TOKEN, {}, { deploymentType: 'PHYSICAL', physicalSetupMode: 'existing' });
    expect(out.hotspotSetupScript).toBe(out.hotspotSetupScriptExisting);
  });

  it('physical, create mode picks the create script', () => {
    const out = buildRouterSetup(TOKEN, {}, { deploymentType: 'PHYSICAL', physicalSetupMode: 'create' });
    expect(out.hotspotSetupScript).toBe(out.hotspotSetupScriptCreate);
  });

  it('chr', () => {
    const out = buildRouterSetup(TOKEN, {}, { deploymentType: 'CHR', chrConfig: DEFAULT_CHR_CONFIG });
    expect(out.scriptOrder).toEqual(['chrBootstrap', 'hotspot', 'connection']);
    expect(out.mikrotikScript.startsWith('# SpaiHub CHR bootstrap')).toBe(true);
    expect(out.hotspotSetupScript).not.toContain('10.10.10.0/24');
    expect(out.hotspotSetupScript).toContain('MikroTik CHR (after bootstrap)');
    expect(out.chrBootstrapScript).toContain('spaihub-backup-before');
    expect(out).toMatchSnapshot();
  });

  it('rejects bad interface names', () => {
    expect(normalizePhysicalSetupOptions({ lanInterface: 'bad name!' })).toEqual({
      error: 'Invalid LAN interface name',
    });
    expect(normalizePhysicalSetupOptions({ wanInterface: 'x;y' })).toEqual({
      error: 'Invalid WAN interface name',
    });
    expect(buildRouterSetup(TOKEN, {}, { lanInterface: 'bad name!' })).toEqual({
      error: 'Invalid LAN interface name',
    });
  });
});
