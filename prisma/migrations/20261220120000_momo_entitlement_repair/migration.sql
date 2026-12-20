-- sessionEnd is shortened on portal logout; entitlement must stay sessionStart + package duration.
UPDATE "Transaction" AS t
SET "entitlementEndsAt" = t."sessionStart" + (p."durationMinutes" * INTERVAL '1 minute')
FROM "Package" AS p
WHERE t."packageId" = p.id
  AND t."status" = 'SUCCESS'
  AND t."voucherId" IS NULL
  AND t."subscriberPhone" <> 'VOUCHER'
  AND t."amountXaf" > 0
  AND t."sessionStart" IS NOT NULL
  AND p."durationMinutes" > 0;