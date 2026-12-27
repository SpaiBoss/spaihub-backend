import prisma from '../utils/prisma.js';

/**
 * Update usageBytesSeen from hotspot-active polls (display-only; router enforces caps).
 * Reconnect may reset per-session counters — we accumulate segments when totals drop.
 */
export async function ingestHotspotActiveUsage(routerId, entries, now = new Date()) {
  if (!entries?.length) return;

  for (const row of entries) {
    const username = String(row.username || '').trim();
    if (!username) continue;
    const bytesIn = Number(row.bytesIn) || 0;
    const bytesOut = Number(row.bytesOut) || 0;
    if (bytesIn === 0 && bytesOut === 0 && row.bytesIn === undefined) continue;

    const sessionTotal = BigInt(bytesIn + bytesOut);

    const tx = await prisma.transaction.findFirst({
      where: {
        routerId,
        hotspotUsername: username,
        status: 'SUCCESS',
        sessionEnd: { gt: now },
      },
      orderBy: { sessionEnd: 'desc' },
      select: { id: true, usageBytesSeen: true },
    });
    if (!tx) continue;

    const prev = tx.usageBytesSeen != null ? BigInt(tx.usageBytesSeen) : 0n;
    let next = prev;
    if (sessionTotal >= prev) {
      next = sessionTotal;
    } else {
      // Counter reset (reconnect): add the new session segment to prior total.
      next = prev + sessionTotal;
    }
    if (next === prev) continue;

    await prisma.transaction.update({
      where: { id: tx.id },
      data: {
        usageBytesSeen: next,
        usageReportedAt: now,
      },
    });
  }
}

export function usageFieldsForApi(transaction, packageRow) {
  const capMb = packageRow?.dataCapMb ?? null;
  const allowanceBytes =
    capMb != null && capMb > 0 ? BigInt(capMb) * 1024n * 1024n : null;
  const seen = transaction.usageBytesSeen != null ? BigInt(transaction.usageBytesSeen) : null;
  let remainingBytes = null;
  if (allowanceBytes != null && seen != null) {
    remainingBytes = seen >= allowanceBytes ? 0n : allowanceBytes - seen;
  }
  return {
    usageBytesSeen: seen != null ? seen.toString() : null,
    usageReportedAt: transaction.usageReportedAt ?? null,
    dataCapMb: capMb,
    remainingBytes: remainingBytes != null ? remainingBytes.toString() : null,
  };
}