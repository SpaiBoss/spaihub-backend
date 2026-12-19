-- Voucher time runs from first use; logout no longer ends it.
ALTER TABLE "Voucher" ADD COLUMN "entitlementEndsAt" TIMESTAMP(3);
ALTER TABLE "Voucher" ADD COLUMN "routerReleasedAt" TIMESTAMP(3);

UPDATE "Voucher" AS v
SET "entitlementEndsAt" = v."redeemedAt" + (p."durationMinutes" * INTERVAL '1 minute')
FROM "Package" AS p
WHERE v."packageId" = p."id"
  AND v."status" = 'REDEEMED'
  AND v."redeemedAt" IS NOT NULL
  AND v."entitlementEndsAt" IS NULL;

-- Tickets that already ended were cleaned up by the old kick path; do not sweep them again.
UPDATE "Voucher"
SET "routerReleasedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'REDEEMED'
  AND ("entitlementEndsAt" IS NULL OR "entitlementEndsAt" <= CURRENT_TIMESTAMP);
