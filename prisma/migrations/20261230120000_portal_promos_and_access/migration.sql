-- CreateEnum
CREATE TYPE "PortalPromoSubscriptionStatus" AS ENUM ('ACTIVE', 'PAST_DUE', 'CANCELLED', 'COMP');
CREATE TYPE "PortalPromoBillingMode" AS ENUM ('WALLET', 'COMP');
CREATE TYPE "PortalPromoCtaType" AS ENUM ('WHATSAPP', 'URL');
CREATE TYPE "AccessClass" AS ENUM ('INTERNET_ONLY', 'MEDIA_ONLY', 'COMBO');
CREATE TYPE "LocationAccessEngineeringStatus" AS ENUM ('PENDING', 'ACTIVE');
CREATE TYPE "PortalPromoEventType" AS ENUM ('IMPRESSION', 'CLICK');

-- AlterEnum
ALTER TYPE "WalletLedgerType" ADD VALUE 'PORTAL_PROMO_RENEWAL';
ALTER TYPE "WalletLedgerType" ADD VALUE 'PORTAL_PROMO_REFUND';

-- AlterEnum
ALTER TYPE "OwnerNotificationType" ADD VALUE 'PORTAL_PROMO_PAUSED';
ALTER TYPE "OwnerNotificationType" ADD VALUE 'PORTAL_PROMO_ACTIVE';

-- AlterTable
ALTER TABLE "Owner" ADD COLUMN "portalPromosAllowed" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Package" ADD COLUMN "accessClass" "AccessClass" NOT NULL DEFAULT 'INTERNET_ONLY';

-- CreateTable
CREATE TABLE "PortalPromoPlatformSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "defaultPriceXaf" INTEGER NOT NULL DEFAULT 2000,
    "maxOwnerSlides" INTEGER NOT NULL DEFAULT 3,
    "globalKillSwitch" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortalPromoPlatformSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PortalPromoPlatformItem" (
    "id" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "imageKey" TEXT,
    "ctaType" "PortalPromoCtaType" NOT NULL,
    "ctaValue" TEXT NOT NULL,
    "ctaMessage" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "activeFrom" TIMESTAMP(3),
    "activeTo" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortalPromoPlatformItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LocationPortalPromoSubscription" (
    "locationId" TEXT NOT NULL,
    "status" "PortalPromoSubscriptionStatus" NOT NULL DEFAULT 'CANCELLED',
    "billingMode" "PortalPromoBillingMode" NOT NULL DEFAULT 'WALLET',
    "priceOverrideXaf" INTEGER,
    "nextRenewalAt" TIMESTAMP(3),
    "pastDueSince" TIMESTAMP(3),
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "currentPeriodStart" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationPortalPromoSubscription_pkey" PRIMARY KEY ("locationId")
);

CREATE TABLE "LocationOwnerPromoSlide" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "imageKey" TEXT,
    "ctaType" "PortalPromoCtaType" NOT NULL,
    "ctaValue" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationOwnerPromoSlide_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LocationAccessEngineering" (
    "locationId" TEXT NOT NULL,
    "status" "LocationAccessEngineeringStatus" NOT NULL DEFAULT 'PENDING',
    "enabledAccessClasses" "AccessClass"[] DEFAULT ARRAY[]::"AccessClass"[],
    "mediaEndpointUrl" TEXT,
    "mediaDisplayName" TEXT,
    "compoundFtaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "ftaPlaylistVersionId" TEXT,
    "technicianNotes" TEXT,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationAccessEngineering_pkey" PRIMARY KEY ("locationId")
);

CREATE TABLE "FtaPlaylistVersion" (
    "id" TEXT NOT NULL,
    "regionCode" TEXT NOT NULL,
    "versionLabel" TEXT NOT NULL,
    "manifestKey" TEXT NOT NULL,
    "guestGuideUrl" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deprecatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FtaPlaylistVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PortalPromoEvent" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "eventType" "PortalPromoEventType" NOT NULL,
    "slot" TEXT NOT NULL,
    "ownerSlideId" TEXT,
    "platformItemId" TEXT,
    "routerTokenHash" TEXT,
    "dayBucket" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalPromoEvent_pkey" PRIMARY KEY ("id")
);

INSERT INTO "PortalPromoPlatformSettings" ("id", "defaultPriceXaf", "maxOwnerSlides", "globalKillSwitch", "updatedAt")
VALUES (1, 2000, 3, false, CURRENT_TIMESTAMP);

-- AddForeignKey
ALTER TABLE "LocationPortalPromoSubscription" ADD CONSTRAINT "LocationPortalPromoSubscription_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationOwnerPromoSlide" ADD CONSTRAINT "LocationOwnerPromoSlide_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationAccessEngineering" ADD CONSTRAINT "LocationAccessEngineering_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PortalPromoEvent" ADD CONSTRAINT "PortalPromoEvent_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "LocationOwnerPromoSlide_locationId_sortOrder_idx" ON "LocationOwnerPromoSlide"("locationId", "sortOrder");
CREATE INDEX "PortalPromoEvent_locationId_dayBucket_idx" ON "PortalPromoEvent"("locationId", "dayBucket");
CREATE INDEX "PortalPromoEvent_platformItemId_dayBucket_idx" ON "PortalPromoEvent"("platformItemId", "dayBucket");
CREATE INDEX "PortalPromoEvent_ownerSlideId_dayBucket_idx" ON "PortalPromoEvent"("ownerSlideId", "dayBucket");