-- CreateTable
CREATE TABLE "CampaignPageSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "approvalMode" TEXT NOT NULL DEFAULT 'ai',
    "reviewTargetMinutes" INTEGER NOT NULL DEFAULT 15,
    "extraMaxRunDays" INTEGER NOT NULL DEFAULT 30,
    "extraAiCopy" INTEGER NOT NULL DEFAULT 10,
    "extraAiImages" INTEGER NOT NULL DEFAULT 5,
    "imageRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "blockedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignPageSettings_pkey" PRIMARY KEY ("id")
);

