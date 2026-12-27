CREATE TABLE "OwnerPushDevice" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    CONSTRAINT "OwnerPushDevice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OwnerPushDelivery" (
    "notificationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "ticketId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OwnerPushDelivery_pkey" PRIMARY KEY ("notificationId", "deviceId")
);

CREATE UNIQUE INDEX "OwnerPushDevice_token_key" ON "OwnerPushDevice"("token");
CREATE INDEX "OwnerPushDevice_ownerId_idx" ON "OwnerPushDevice"("ownerId");
CREATE INDEX "OwnerPushDelivery_deviceId_idx" ON "OwnerPushDelivery"("deviceId");
CREATE INDEX "OwnerPushDelivery_nextAttemptAt_idx" ON "OwnerPushDelivery"("nextAttemptAt");

ALTER TABLE "OwnerPushDevice" ADD CONSTRAINT "OwnerPushDevice_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Owner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OwnerPushDelivery" ADD CONSTRAINT "OwnerPushDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "OwnerNotification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OwnerPushDelivery" ADD CONSTRAINT "OwnerPushDelivery_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "OwnerPushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
