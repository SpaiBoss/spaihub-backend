/**
 * Refund a portal promo subscription charge (support / test cleanup).
 *
 *   node scripts/refundPortalPromoSubscription.mjs --owner-email user@example.com --location-id <uuid>
 *   node scripts/refundPortalPromoSubscription.mjs --owner-name "Tifa Eric" --latest
 */
import 'dotenv/config';
import prisma from '../src/utils/prisma.js';
import {
  findLatestPortalPromoRenewalReference,
  refundPortalPromoCharge,
} from '../src/services/portalPromoRefund.js';

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

const ownerEmail = arg('owner-email');
const ownerName = arg('owner-name');
const locationId = arg('location-id');
const locationName = arg('location-name');
const latest = process.argv.includes('--latest');
const note = arg('note') || 'Support refund — portal promos test charge';

async function resolveOwner() {
  if (ownerEmail) {
    return prisma.owner.findUnique({ where: { email: ownerEmail.toLowerCase() } });
  }
  if (ownerName) {
    return prisma.owner.findFirst({
      where: { name: { contains: ownerName, mode: 'insensitive' } },
    });
  }
  throw new Error('Pass --owner-email or --owner-name');
}

async function resolveLocation(ownerId) {
  if (locationId) {
    return prisma.location.findFirst({ where: { id: locationId, ownerId } });
  }
  if (locationName) {
    return prisma.location.findFirst({
      where: { ownerId, name: { contains: locationName, mode: 'insensitive' } },
    });
  }
  if (latest) {
    return prisma.location.findFirst({
      where: { ownerId },
      orderBy: { updatedAt: 'desc' },
    });
  }
  throw new Error('Pass --location-id, --location-name, or --latest');
}

async function main() {
  const owner = await resolveOwner();
  if (!owner) {
    console.error('Owner not found');
    process.exit(1);
  }
  const location = await resolveLocation(owner.id);
  if (!location) {
    console.error('Location not found');
    process.exit(1);
  }

  const referenceId = await findLatestPortalPromoRenewalReference(owner.id, location.id);
  if (!referenceId) {
    console.error('No PORTAL_PROMO_RENEWAL ledger entry for this owner/location');
    process.exit(1);
  }

  console.log(`Owner: ${owner.name} <${owner.email}>`);
  console.log(`Location: ${location.name} (${location.id})`);
  console.log(`Reference: ${referenceId}`);

  const result = await refundPortalPromoCharge({
    ownerId: owner.id,
    locationId: location.id,
    referenceId,
    note,
    clawBackPlatformRevenue: false,
  });

  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(`Refunded ${result.refundedXaf} XAF. Wallet balance now ${result.walletBalance} XAF.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());