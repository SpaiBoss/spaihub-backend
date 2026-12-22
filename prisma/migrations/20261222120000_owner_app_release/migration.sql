-- Owner Android APK metadata (R2 object key + download counter).
CREATE TABLE "OwnerAppRelease" (
    "id" TEXT NOT NULL,
    "versionLabel" TEXT NOT NULL,
    "r2ObjectKey" TEXT NOT NULL,
    "releaseNotes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OwnerAppRelease_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OwnerAppRelease_isActive_idx" ON "OwnerAppRelease"("isActive");