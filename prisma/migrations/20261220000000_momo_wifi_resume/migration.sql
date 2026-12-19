-- MoMo paid sessions keep browsing time after portal logout; guests sign in again with phone + WiFi PIN.
ALTER TABLE "Transaction" ADD COLUMN "entitlementEndsAt" TIMESTAMP(3);
ALTER TABLE "Transaction" ADD COLUMN "routerReleasedAt" TIMESTAMP(3);

UPDATE "Transaction"
SET "entitlementEndsAt" = "sessionEnd"
WHERE "status" = 'SUCCESS'
  AND "voucherId" IS NULL
  AND "subscriberPhone" <> 'VOUCHER'
  AND "amountXaf" > 0
  AND "sessionEnd" IS NOT NULL
  AND "entitlementEndsAt" IS NULL;

UPDATE "Transaction"
SET "routerReleasedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'SUCCESS'
  AND "voucherId" IS NULL
  AND "subscriberPhone" <> 'VOUCHER'
  AND "amountXaf" > 0
  AND "entitlementEndsAt" IS NOT NULL
  AND "entitlementEndsAt" <= CURRENT_TIMESTAMP
  AND "routerReleasedAt" IS NULL;