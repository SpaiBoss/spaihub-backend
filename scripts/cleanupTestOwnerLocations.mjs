import prisma from '../src/utils/prisma.js';

const OWNER_EMAIL = 'test@spaihub.local';
const KEEP_LOCATION_NAME = 'Kotto';

async function main() {
  const owner = await prisma.owner.findUnique({
    where: { email: OWNER_EMAIL },
    include: {
      locations: {
        include: {
          _count: {
            select: {
              routers: true,
              packages: true,
              transactions: true,
              vouchers: true,
            },
          },
        },
        orderBy: { name: 'asc' },
      },
    },
  });

  if (!owner) {
    console.error(`Owner not found: ${OWNER_EMAIL}`);
    process.exit(1);
  }

  console.log(`Owner: ${owner.name} (${owner.email})`);
  console.log('Locations before cleanup:');
  for (const loc of owner.locations) {
    console.log(
      `  - ${loc.name} [${loc.id}] active=${loc.isActive} routers=${loc._count.routers} packages=${loc._count.packages} tx=${loc._count.transactions} vouchers=${loc._count.vouchers}`
    );
  }

  const keep = owner.locations.find(
    (loc) => loc.name.trim().toLowerCase() === KEEP_LOCATION_NAME.toLowerCase()
  );

  if (!keep) {
    console.error(`Keep location "${KEEP_LOCATION_NAME}" not found for ${OWNER_EMAIL}`);
    process.exit(1);
  }

  const toDelete = owner.locations.filter((loc) => loc.id !== keep.id);

  if (toDelete.length === 0) {
    console.log(`Nothing to delete. Only "${keep.name}" remains.`);
    return;
  }

  console.log(`\nKeeping: ${keep.name} [${keep.id}]`);
  console.log(`Deleting ${toDelete.length} location(s): ${toDelete.map((l) => l.name).join(', ')}`);

  for (const loc of toDelete) {
    await prisma.location.delete({ where: { id: loc.id } });
    console.log(`Deleted: ${loc.name}`);
  }

  const remaining = await prisma.location.findMany({
    where: { ownerId: owner.id },
    include: {
      routers: { where: { isActive: true }, select: { id: true, name: true, routerToken: true } },
      packages: { where: { isActive: true }, select: { id: true, name: true } },
    },
    orderBy: { name: 'asc' },
  });

  console.log('\nRemaining locations:');
  console.log(JSON.stringify(remaining, null, 2));
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
