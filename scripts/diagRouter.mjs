import prisma from '../src/utils/prisma.js';

const routers = await prisma.router.findMany({
  where: { isActive: true },
  include: { location: { select: { name: true } } },
  orderBy: { lastSeenAt: 'desc' },
});

for (const r of routers) {
  const pending = await prisma.routerCommand.count({
    where: {
      routerId: r.id,
      type: 'GRANT_ACCESS',
      status: { in: ['PENDING', 'DISPATCHED', 'FAILED'] },
      createdAt: { gte: new Date(Date.now() - 86400000) },
    },
  });
  const acked = await prisma.routerCommand.count({
    where: {
      routerId: r.id,
      type: 'GRANT_ACCESS',
      status: 'ACKNOWLEDGED',
      createdAt: { gte: new Date(Date.now() - 86400000) },
    },
  });
  console.log(
    JSON.stringify({
      location: r.location.name,
      router: r.name,
      status: r.status,
      lastSeen: r.lastSeenAt,
      pendingGrants24h: pending,
      ackedGrants24h: acked,
    })
  );
}

const vouchers = await prisma.transaction.findMany({
  where: { voucherId: { not: null } },
  orderBy: { createdAt: 'desc' },
  take: 5,
  select: {
    createdAt: true,
    status: true,
    sessionEnd: true,
    hotspotUsername: true,
    subscriberMac: true,
    location: { select: { name: true } },
    voucher: { select: { status: true, code: true } },
  },
});
console.log('--- recent voucher sessions ---');
console.log(JSON.stringify(vouchers, null, 2));

await prisma.$disconnect();
