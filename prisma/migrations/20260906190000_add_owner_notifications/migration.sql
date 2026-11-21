-- CreateEnum
CREATE TYPE "OwnerNotificationType" AS ENUM ('PAYMENT_RECEIVED', 'WITHDRAWAL_STATUS', 'ROUTER_OFFLINE', 'LOW_WALLET');

-- CreateTable
CREATE TABLE "OwnerNotification" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "type" "OwnerNotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "meta" JSONB,
    "readAt" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnerNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerNotificationPrefs" (
    "ownerId" TEXT NOT NULL,
    "emailPayment" BOOLEAN NOT NULL DEFAULT true,
    "emailWithdrawal" BOOLEAN NOT NULL DEFAULT true,
    "emailRouterOffline" BOOLEAN NOT NULL DEFAULT true,
    "emailLowWallet" BOOLEAN NOT NULL DEFAULT true,
    "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
    "lowWalletThresholdXaf" INTEGER NOT NULL DEFAULT 5000,

    CONSTRAINT "OwnerNotificationPrefs_pkey" PRIMARY KEY ("ownerId")
);

-- CreateIndex
CREATE INDEX "OwnerNotification_ownerId_createdAt_idx" ON "OwnerNotification"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "OwnerNotification_ownerId_readAt_idx" ON "OwnerNotification"("ownerId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerNotification_ownerId_type_referenceId_key" ON "OwnerNotification"("ownerId", "type", "referenceId");

-- AddForeignKey
ALTER TABLE "OwnerNotification" ADD CONSTRAINT "OwnerNotification_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Owner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerNotificationPrefs" ADD CONSTRAINT "OwnerNotificationPrefs_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Owner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
