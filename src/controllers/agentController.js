import prisma from '../utils/prisma.js';
import {
  fetchPendingCommands,
  acknowledgeCommands,
} from '../services/routerCommandService.js';
import { ingestUsageEvent } from '../services/usageLedger.js';
import { enforceExhaustedSessions } from '../services/entitlementService.js';

/** GET /api/agent/commands — pending commands for this node (same queue as MikroTik pull). */
export async function getAgentCommands(req, res, next) {
  try {
    const commands = await fetchPendingCommands(req.router.id);
    // Agent-facing shape: id, type, payload (already contains action/auth fields for openNDS).
    res.json({
      routerId: req.router.id,
      commands: commands.map((c) => ({
        id: c.id,
        type: c.type,
        payload: c.payload,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/agent/commands/ack  { success, error?, commandIds? } */
export async function ackAgentCommands(req, res, next) {
  try {
    const { success = true, error, commandIds } = req.body ?? {};
    const count = await acknowledgeCommands(req.router.id, {
      success: Boolean(success),
      error,
      commandIds: Array.isArray(commandIds) ? commandIds : undefined,
    });
    res.json({ acknowledged: count });
  } catch (err) {
    next(err);
  }
}

/** POST /api/agent/heartbeat — marks the router online (same as MikroTik heartbeat). */
export async function agentHeartbeat(req, res, next) {
  try {
    const { applyRouterHeartbeat } = await import('../services/routerHeartbeatUpdate.js');
    const result = await applyRouterHeartbeat(req.router.id, req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/agent/usage — one or more usage events from the agent.
 * Body: { events: [{ eventId, username, kind, inputOctets, outputOctets, sessionSeconds, sessionId?, recordedAt? }] }
 * Idempotent on eventId.
 */
export async function reportAgentUsage(req, res, next) {
  try {
    const events = Array.isArray(req.body?.events) ? req.body.events : [];
    if (!events.length) {
      return res.status(400).json({ error: 'events array is required' });
    }

    let inserted = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const raw of events.slice(0, 100)) {
      const result = await ingestUsageEvent(req.router, raw);
      if (result === 'inserted') inserted += 1;
      else if (result === 'duplicate') duplicates += 1;
      else skipped += 1;
    }

    const ended = await enforceExhaustedSessions(req.router.id);
    res.json({ inserted, duplicates, skipped, ended });
  } catch (err) {
    next(err);
  }
}
