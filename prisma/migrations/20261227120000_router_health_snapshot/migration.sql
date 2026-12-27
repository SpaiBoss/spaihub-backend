-- AlterTable
ALTER TABLE "Router" ADD COLUMN "healthSnapshot" JSONB;
ALTER TABLE "Router" ADD COLUMN "healthAt" TIMESTAMP(3);