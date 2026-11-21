/**
 * Agent protocol harness: exercises the same HTTP shapes the shell agent uses,
 * against the real controller functions with a mocked Prisma / command service.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => ({
  prisma: {
    router: { findFirst: vi.fn(), update: vi.fn() },
    usageRecord: { create: vi.fn() },
    routerCommand: { create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  },
  fetchPendingCommands: vi.fn(),
  acknowledgeCommands: vi.fn(),
}));

vi.mock('../../src/utils/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../src/utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/services/routerCommandService.js', () => ({
  fetchPendingCommands: mocks.fetchPendingCommands,
  acknowledgeCommands: mocks.acknowledgeCommands,
}));
vi.mock('../../src/services/usageLedger.js', () => ({
  ingestUsageEvent: vi.fn(),
}));
vi.mock('../../src/services/entitlementService.js', () => ({
  enforceExhaustedSessions: vi.fn(async () => 0),
}));

import { authenticateAgent } from '../../src/middleware/agentAuth.js';
import {
  getAgentCommands,
  ackAgentCommands,
  agentHeartbeat,
  reportAgentUsage,
} from '../../src/controllers/agentController.js';
import { openNdsFas } from '../../src/controllers/openNdsFasController.js';
import { hashAgentToken } from '../../src/services/nodeSecrets.js';
import { ingestUsageEvent } from '../../src/services/usageLedger.js';
import { enforceExhaustedSessions } from '../../src/services/entitlementService.js';

const { prisma, fetchPendingCommands, acknowledgeCommands } = mocks;

const TOKEN = 'sha_test_agent_token_for_protocol_harness';
const HASH = hashAgentToken(TOKEN);
const router = {
  id: 'router-opennds-1',
  adapterType: 'opennds',
  agentTokenRef: HASH,
  isActive: true,
  routerToken: 'portal-tok',
  location: { id: 'loc-1', name: 'Cafe' },
};

function res() {
  const out = { statusCode: 200, body: undefined, headers: {}, redirected: null };
  out.status = (c) => {
    out.statusCode = c;
    return out;
  };
  out.json = (b) => {
    out.body = b;
    return out;
  };
  out.send = (b) => {
    out.body = b;
    return out;
  };
  out.redirect = (code, url) => {
    out.statusCode = code;
    out.redirected = url;
    return out;
  };
  out.setHeader = () => {};
  return out;
}

async function asAgent(handler, req = {}) {
  const r = res();
  const full = {
    headers: { authorization: `Bearer ${TOKEN}` },
    body: {},
    query: {},
    ...req,
  };
  await new Promise((resolve, reject) => {
    authenticateAgent(full, r, (err) => {
      if (err) reject(err);
      else if (r.statusCode >= 400) resolve();
      else resolve(handler(full, r, reject).then(() => {}, reject));
    });
  });
  // If auth already wrote a response, return it
  if (r.body !== undefined || r.statusCode >= 400) return r;
  await handler(full, r, () => {});
  return r;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.FRONTEND_URL = 'https://portal.spaihub.test';
  prisma.router.findFirst.mockResolvedValue(router);
  prisma.router.update.mockResolvedValue(router);
  fetchPendingCommands.mockResolvedValue([]);
  acknowledgeCommands.mockResolvedValue(0);
  prisma.usageRecord.create.mockResolvedValue({});
});

describe('shell agent package', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'agents', 'opennds');

  it('ships installable ash scripts that never embed a sample secret', () => {
    const agent = readFileSync(join(root, 'spaihub-agent.sh'), 'utf8');
    const install = readFileSync(join(root, 'install.sh'), 'utf8');
    const init = readFileSync(join(root, 'spaihub-agent.init'), 'utf8');
    expect(agent.startsWith('#!/bin/sh')).toBe(true);
    expect(agent).toContain('/api/agent/commands');
    expect(agent).toContain('/api/agent/heartbeat');
    expect(agent).toContain('ndsctl');
    expect(agent).toContain('Authorization: Bearer');
    expect(agent).not.toMatch(/sha_[A-Za-z0-9]{20,}/);
    expect(install).toContain('/etc/spaihub-agent.env');
    expect(install).toContain('chmod 600');
    expect(init).toContain('procd');
  });
});

describe('agent HTTP protocol', () => {
  it('rejects missing or wrong tokens', async () => {
    const r = res();
    await authenticateAgent({ headers: {} }, r, () => {});
    expect(r.statusCode).toBe(401);

    prisma.router.findFirst.mockResolvedValue(null);
    const r2 = res();
    await authenticateAgent({ headers: { 'x-agent-token': 'nope' } }, r2, () => {});
    expect(r2.statusCode).toBe(401);
  });

  it('looks up the node by hashed token (constant-time verify)', async () => {
    expect(HASH).toBe(createHash('sha256').update(TOKEN, 'utf8').digest('hex'));
    const r = await asAgent(agentHeartbeat);
    expect(r.body).toEqual({ status: 'ok' });
    expect(prisma.router.findFirst.mock.calls[0][0].where.agentTokenRef).toBe(HASH);
    expect(prisma.router.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: router.id }, data: expect.objectContaining({ status: 'ONLINE' }) })
    );
  });

  it('returns commands in the shape the shell agent parses', async () => {
    fetchPendingCommands.mockResolvedValue([
      {
        id: 'cmd-1',
        type: 'GRANT_ACCESS',
        payload: {
          action: 'auth',
          sessionId: 'tx-1',
          clientIp: '10.0.0.8',
          clientMac: 'AA:BB:CC:DD:EE:FF',
          sessionSeconds: 3600,
          uploadRateKbps: 8000,
          downloadRateKbps: 24000,
        },
        createdAt: new Date(),
      },
    ]);
    const r = await asAgent(getAgentCommands);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0]).toMatchObject({
      id: 'cmd-1',
      type: 'GRANT_ACCESS',
      payload: { action: 'auth', clientIp: '10.0.0.8' },
    });
  });

  it('acks success and failure the way the agent posts them', async () => {
    acknowledgeCommands.mockResolvedValue(2);
    let r = await asAgent(ackAgentCommands, {
      body: { success: true, commandIds: ['cmd-1', 'cmd-2'] },
    });
    expect(r.body.acknowledged).toBe(2);
    expect(acknowledgeCommands).toHaveBeenCalledWith(router.id, {
      success: true,
      error: undefined,
      commandIds: ['cmd-1', 'cmd-2'],
    });

    acknowledgeCommands.mockResolvedValue(1);
    r = await asAgent(ackAgentCommands, {
      body: { success: false, error: 'ndsctl failed', commandIds: ['cmd-3'] },
    });
    expect(acknowledgeCommands.mock.calls.at(-1)[1]).toMatchObject({
      success: false,
      error: 'ndsctl failed',
      commandIds: ['cmd-3'],
    });
  });

  it('ingests usage events through the ledger and runs fallback enforcement', async () => {
    ingestUsageEvent
      .mockResolvedValueOnce('inserted')
      .mockResolvedValueOnce('duplicate');
    enforceExhaustedSessions.mockResolvedValue(0);

    const r = await asAgent(reportAgentUsage, {
      body: {
        events: [
          { eventId: 'e1', username: '670000000', kind: 'interim', inputOctets: 1, outputOctets: 2, sessionSeconds: 10 },
          { eventId: 'e1', username: '670000000', kind: 'interim', inputOctets: 1, outputOctets: 2, sessionSeconds: 10 },
        ],
      },
    });
    expect(r.body).toEqual({ inserted: 1, duplicates: 1, skipped: 0, ended: 0 });
    expect(enforceExhaustedSessions).toHaveBeenCalledWith(router.id);
  });
});

describe('openNDS FAS', () => {
  it('redirects to the portal with client mac/ip and never echoes secrets', async () => {
    prisma.router.findFirst.mockResolvedValue(router);
    const r = res();
    await openNdsFas(
      {
        query: {
          gatewayname: router.id,
          clientmac: 'AA:BB:CC:DD:EE:FF',
          clientip: '10.0.0.8',
          tok: 'nds-tok',
        },
        body: {},
      },
      r,
      () => {}
    );
    expect(r.statusCode).toBe(302);
    expect(r.redirected).toContain(`/portal/${router.routerToken}`);
    expect(r.redirected).toContain('mac=AA');
    expect(r.redirected).toContain('adapter=opennds');
    expect(r.redirected).not.toContain(TOKEN);
  });
});
