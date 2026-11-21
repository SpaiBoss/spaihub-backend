import prisma from '../src/utils/prisma.js';

const router = await prisma.router.findFirst({
  where: { location: { name: 'Mbingfibi' }, isActive: true },
  select: { id: true, name: true, status: true, lastSeenAt: true },
});

if (!router) {
  console.log('Router not found');
  process.exit(0);
}

const commands = await prisma.routerCommand.findMany({
  where: { routerId: router.id, type: 'GRANT_ACCESS' },
  orderBy: { createdAt: 'desc' },
  take: 8,
  select: {
    id: true,
    status: true,
    attempts: true,
    createdAt: true,
    dispatchedAt: true,
    acknowledgedAt: true,
    lastError: true,
    payload: true,
  },
});

console.log('router:', router);
const tx = await prisma.transaction.findFirst({
  where: { hotspotUsername: 'SPAI-RGL7-TKZZ' },
  select: { routerId: true },
});
console.log('voucher tx routerId:', tx?.routerId, 'matches:', tx?.routerId === router.id);
console.log('commands:', JSON.stringify(commands, null, 2));

await prisma.$disconnect();
