-- Capability profile overrides and audit trail. Additive only.
-- Rollback: backend/prisma/rollbacks/20261121040000_capability_profiles.down.sql

-- AlterTable Router
ALTER TABLE "Router" ADD COLUMN "capabilitiesOverriddenAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CapabilityProfileOverride" (
    "profileId" TEXT NOT NULL,
    "capabilities" JSONB NOT NULL,
    "flagVerification" JSONB,
    "note" TEXT,
    "updatedByAdminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CapabilityProfileOverride_pkey" PRIMARY KEY ("profileId")
);

-- CreateTable
CREATE TABLE "CapabilityAudit" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "note" TEXT,
    "adminId" TEXT NOT NULL,
    "adminEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapabilityAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CapabilityAudit_scope_targetId_createdAt_idx" ON "CapabilityAudit"("scope", "targetId", "createdAt");
