#!/usr/bin/env node
/**
 * Print wg set commands for RADIUS nodes that have WireGuard keys configured.
 * Run on the RADIUS VPS after owners set wireguardPublicKey + wireguardTunnelIp on their router.
 *
 * Usage: node scripts/wireguard-sync-peers.mjs
 * Env: WIREGUARD_INTERFACE (default wg0)
 */
import 'dotenv/config';
import prisma from '../src/utils/prisma.js';

const WG_IF = process.env.WIREGUARD_INTERFACE || 'wg0';

async function main() {
  const rows = await prisma.router.findMany({
    where: {
      isActive: true,
      wireguardPublicKey: { not: null },
      wireguardTunnelIp: { not: null },
    },
    select: {
      id: true,
      name: true,
      wireguardPublicKey: true,
      wireguardTunnelIp: true,
    },
    orderBy: { name: 'asc' },
  });

  if (!rows.length) {
    console.log('# No routers with WireGuard peer fields set.');
    return;
  }

  console.log(`# Apply on RADIUS VPS (interface ${WG_IF})`);
  for (const row of rows) {
    const tunnel = String(row.wireguardTunnelIp).trim();
    const hostOnly = tunnel.includes('/') ? tunnel.split('/')[0] : tunnel;
    console.log(`# ${row.name} (${row.id})`);
    console.log(
      `wg set ${WG_IF} peer ${row.wireguardPublicKey.trim()} allowed-ips ${hostOnly}/32`
    );
  }
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());