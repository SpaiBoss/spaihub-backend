import 'dotenv/config';
import prisma from '../src/utils/prisma.js';
import { seedDefaultPlatformPromoCatalog } from '../src/services/portalPromoCatalogSeed.js';

const force = process.argv.includes('--force');
const onlyIfEmpty = process.argv.includes('--only-if-empty') || !force;

async function main() {
  const result = await seedDefaultPlatformPromoCatalog({
    onlyIfEmpty,
    force,
  });
  if (result.skipped) {
    console.log(`Skipped: ${result.reason}${result.count != null ? ` (${result.count} items)` : ''}`);
    if (result.reason === 'use_force_or_only_if_empty') {
      console.log('Use --force to upsert defaults, or --only-if-empty on empty DB only.');
    }
  } else {
    console.log(`Seeded ${result.upserted} platform catalog item(s).`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());