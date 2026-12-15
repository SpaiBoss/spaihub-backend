-- Voucher platform fee: owner gate, printed face value, ledger type.
ALTER TYPE "WalletLedgerType" ADD VALUE IF NOT EXISTS 'VOUCHER_PLATFORM_FEE';

ALTER TABLE "Owner" ADD COLUMN "vouchersEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Owner" ADD COLUMN "voucherAccessRequestedAt" TIMESTAMP(3);

ALTER TABLE "Voucher" ADD COLUMN "faceValueXaf" INTEGER;

UPDATE "Voucher" AS v
SET "faceValueXaf" = p."priceXaf"
FROM "Package" AS p
WHERE v."packageId" = p."id"
  AND v."status" = 'UNUSED'
  AND v."faceValueXaf" IS NULL;
