import prisma from '../utils/prisma.js';
import { getAdapter } from '../adapters/defaultRegistry.js';
import { ADAPTER_IDS } from '../adapters/types.js';
import logger from '../utils/logger.js';

function normalizeMacLoose(value) {
  if (!value) return null;
  const hex = String(value).replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (hex.length !== 12) return String(value).trim().toUpperCase();
  return hex.match(/.{2}/g).join(':');
}

async function resolveUsernameFromMac(routerId, clientMac) {
  const mac = normalizeMacLoose(clientMac);
  if (!mac) return null;
  const now = new Date();
  const tx = await prisma.transaction.findFirst({
    where: {
      routerId,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
      OR: [
        { subscriberMac: mac },
        { subscriberMac: mac.replace(/:/g, '-') },
        { subscriberMac: mac.replace(/:/g, '') },
      ],
    },
    orderBy: { sessionEnd: 'desc' },
    select: { hotspotUsername: true, id: true },
  });
  return tx ? { username: tx.hotspotUsername, sessionId: tx.id } : null;
}

/**
 * Persist one normalized usage event. Idempotent on eventId (unique).
 * @returns {'inserted'|'duplicate'|'skipped'}
 */
export async function ingestUsageEvent(router, rawEvent) {
  let username = rawEvent?.username ? String(rawEvent.username).trim() : '';
  let sessionId = rawEvent.sessionId ?? null;

  if (!username && rawEvent?.clientMac) {
    const resolved = await resolveUsernameFromMac(router.id, rawEvent.clientMac);
    if (resolved) {
      username = resolved.username;
      sessionId = sessionId || resolved.sessionId;
    }
  }

  if (!rawEvent?.eventId || !username) return 'skipped';

  const adapter = getAdapter(router.adapterType || ADAPTER_IDS.MIKROTIK);
  const record = adapter.normalizeUsage({
    ...rawEvent,
    nodeId: router.id,
    username,
    sessionId,
  });

  try {
    await prisma.usageRecord.create({
      data: {
        eventId: record.eventId,
        routerId: record.nodeId,
        transactionId: record.sessionId || null,
        username: record.username,
        kind: record.kind,
        inputOctets: record.inputOctets,
        outputOctets: record.outputOctets,
        sessionSeconds: record.sessionSeconds,
        source: mapSource(record.source),
        recordedAt: record.recordedAt,
      },
    });
    return 'inserted';
  } catch (err) {
    if (err?.code === 'P2002') return 'duplicate';
    logger.warn({ err: err.message, eventId: rawEvent.eventId }, 'usage ingest failed');
    throw err;
  }
}

function mapSource(source) {
  if (source === 'radius-acct') return 'RADIUS_ACCT';
  if (source === 'router-api') return 'ROUTER_API';
  return 'AGENT';
}

export async function sumUsageForTransaction(transactionId) {
  const rows = await prisma.usageRecord.findMany({
    where: { transactionId },
    select: { inputOctets: true, outputOctets: true },
  });
  let inputOctets = 0n;
  let outputOctets = 0n;
  for (const row of rows) {
    inputOctets += row.inputOctets;
    outputOctets += row.outputOctets;
  }
  return { inputOctets, outputOctets, totalOctets: inputOctets + outputOctets };
}

/** Conservative overshoot estimate for accounting-fallback caps (bytes). */
export function estimateOvershoot(usedBytes, allowanceBytes) {
  if (allowanceBytes == null) return 0n;
  const used = BigInt(usedBytes ?? 0);
  const cap = BigInt(allowanceBytes);
  return used > cap ? used - cap : 0n;
}