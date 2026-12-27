import { describe, expect, it } from 'vitest';
import { buildFreeTrialRouterOsLines, commandToRouterOs } from '../../src/services/mikrotikScripts.js';
import { applyFreeTrialToggle } from '../../src/services/freeTrial.js';

describe('free trial RouterOS', () => {
  it('generates enable lines with trial uptime and profile', () => {
    const script = buildFreeTrialRouterOsLines(true);
    expect(script).toContain('trial-uptime=5m');
    expect(script).toContain('spaihub-trial');
  });

  it('generates disable lines', () => {
    const script = buildFreeTrialRouterOsLines(false);
    expect(script).toContain('trial-uptime=0s');
    expect(script).toContain('spaihub-trial');
  });

  it('maps UPDATE_FREE_TRIAL commands without username', () => {
    const script = commandToRouterOs({
      id: 'cmd-1',
      type: 'UPDATE_FREE_TRIAL',
      payload: { enabled: true },
    });
    expect(script).toContain('UPDATE_FREE_TRIAL cmd-1');
    expect(script).toContain('trial-uptime=5m');
  });
});

describe('applyFreeTrialToggle validation', () => {
  it('rejects enable without confirmed', async () => {
    const result = await applyFreeTrialToggle(
      { id: 'loc-1', freeTrialEnabled: false },
      true,
      { confirmed: false }
    );
    expect(result.error).toMatch(/Confirm/i);
    expect(result.status).toBe(400);
  });
});