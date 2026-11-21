-- Router adapter foundation. Additive only: every new column has a safe default or is nullable,
-- so existing MikroTik rows stay valid and no existing query changes.
-- Rollback: backend/prisma/rollbacks/20261121030000_router_adapter_foundation.down.sql

-- AlterEnum
ALTER TYPE "RouterCommandType" ADD VALUE IF NOT EXISTS 'SET_LIMITS';

-- CreateEnum
CREATE TYPE "EnforcementMode" AS ENUM ('ROUTER', 'ACCOUNTING_FALLBACK', 'NONE');

-- CreateEnum
CREATE TYPE "UsageSource" AS ENUM ('RADIUS_ACCT', 'AGENT', 'ROUTER_API');

-- AlterTable Router
-- The capabilities default is the MikroTik profile (what SpaiHub does today on MikroTik). It also
-- backfills every existing node, so all current nodes become adapterType = 'mikrotik'.
ALTER TABLE "Router"
  ADD COLUMN "adapterType" TEXT NOT NULL DEFAULT 'mikrotik',
  ADD COLUMN "vendorProfile" TEXT,
  ADD COLUMN "capabilities" JSONB NOT NULL DEFAULT '{"timeLimit":true,"idleTimeout":false,"perUserSpeed":"hard","dataCap":"router","forceDisconnect":true,"liveLimitChange":false,"antiTether":"none","interimAccounting":false,"verification":"verified-docs"}',
  ADD COLUMN "capabilitiesVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "radiusSecretRef" TEXT,
  ADD COLUMN "agentTokenRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Router_agentTokenRef_key" ON "Router"("agentTokenRef");

-- AlterTable Transaction
-- Existing rows are MikroTik sessions enforced on the router.
ALTER TABLE "Transaction"
  ADD COLUMN "adapterType" TEXT NOT NULL DEFAULT 'mikrotik',
  ADD COLUMN "enforcementMode" "EnforcementMode" NOT NULL DEFAULT 'ROUTER',
  ADD COLUMN "routerSessionId" TEXT;

-- AlterTable RouterCommand
-- NULL expiresAt means "never expires", which is how every existing MikroTik command behaves.
ALTER TABLE "RouterCommand"
  ADD COLUMN "expiresAt" TIMESTAMP(3),
  ADD COLUMN "result" JSONB;

-- CreateTable
CREATE TABLE "UsageRecord" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "routerId" TEXT NOT NULL,
    "transactionId" TEXT,
    "username" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputOctets" BIGINT NOT NULL DEFAULT 0,
    "outputOctets" BIGINT NOT NULL DEFAULT 0,
    "sessionSeconds" INTEGER NOT NULL DEFAULT 0,
    "source" "UsageSource" NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UsageRecord_eventId_key" ON "UsageRecord"("eventId");

-- CreateIndex
CREATE INDEX "UsageRecord_routerId_recordedAt_idx" ON "UsageRecord"("routerId", "recordedAt");

-- CreateIndex
CREATE INDEX "UsageRecord_transactionId_idx" ON "UsageRecord"("transactionId");

-- CreateIndex
CREATE INDEX "UsageRecord_username_routerId_idx" ON "UsageRecord"("username", "routerId");

-- AddForeignKey
ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_routerId_fkey" FOREIGN KEY ("routerId") REFERENCES "Router"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;
