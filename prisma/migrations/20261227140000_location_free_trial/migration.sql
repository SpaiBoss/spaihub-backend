-- Location free trial (owner opt-in) + router command type
ALTER TABLE "Location" ADD COLUMN "freeTrialEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Location" ADD COLUMN "freeTrialEnabledAt" TIMESTAMP(3);
ALTER TABLE "Location" ADD COLUMN "freeTrialRiskAcceptedAt" TIMESTAMP(3);
ALTER TABLE "Location" ADD COLUMN "freeTrialRiskVersion" INTEGER;

ALTER TYPE "RouterCommandType" ADD VALUE IF NOT EXISTS 'UPDATE_FREE_TRIAL';