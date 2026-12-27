-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN "usageBytesSeen" BIGINT;
ALTER TABLE "Transaction" ADD COLUMN "usageReportedAt" TIMESTAMP(3);