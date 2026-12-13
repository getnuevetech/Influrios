-- CreateTable
CREATE TABLE "CampaignPage" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "creatorUserId" TEXT,
    "workspaceId" TEXT,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "draft" JSONB NOT NULL DEFAULT '{}',
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "liveRevisionId" TEXT,
    "creditId" TEXT,
    "lastRejection" JSONB,
    "createdByUserId" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "takenDownAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPageRevision" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "assetId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),

    CONSTRAINT "CampaignPageRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPageAsset" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "creatorUserId" TEXT,
    "workspaceId" TEXT,
    "pageId" TEXT,
    "source" TEXT NOT NULL,
    "privatePath" TEXT NOT NULL DEFAULT '',
    "publicPath" TEXT NOT NULL DEFAULT '',
    "auditPath" TEXT NOT NULL DEFAULT '',
    "mime" TEXT NOT NULL DEFAULT '',
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "sha256" TEXT NOT NULL DEFAULT '',
    "altText" TEXT NOT NULL DEFAULT '',
    "crop" JSONB,
    "prompt" TEXT NOT NULL DEFAULT '',
    "reviewedAt" TIMESTAMP(3),
    "deleteAfter" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignPageAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPageReview" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "revisionId" TEXT,
    "mode" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'pending',
    "reasons" JSONB,
    "findings" JSONB,
    "reviewer" TEXT NOT NULL DEFAULT '',
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "CampaignPageReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPagePlacement" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "CampaignPagePlacement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPageEvent" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "placementId" TEXT,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT '',
    "visitorHash" TEXT NOT NULL DEFAULT '',
    "day" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignPageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignAiUsage" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "creatorUserId" TEXT,
    "workspaceId" TEXT,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignAiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignPageCredit" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "creatorUserId" TEXT,
    "workspaceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'available',
    "checkoutSessionId" TEXT,
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "aiCopy" INTEGER NOT NULL DEFAULT 0,
    "aiImages" INTEGER NOT NULL DEFAULT 0,
    "aiCopyUsed" INTEGER NOT NULL DEFAULT 0,
    "aiImagesUsed" INTEGER NOT NULL DEFAULT 0,
    "maxRunDays" INTEGER NOT NULL DEFAULT 30,
    "purchasedByUserId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heldAt" TIMESTAMP(3),
    "spentAt" TIMESTAMP(3),

    CONSTRAINT "CampaignPageCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPage_code_key" ON "CampaignPage"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPage_creditId_key" ON "CampaignPage"("creditId");

-- CreateIndex
CREATE INDEX "CampaignPage_ownerKey_status_idx" ON "CampaignPage"("ownerKey", "status");

-- CreateIndex
CREATE INDEX "CampaignPage_status_startsAt_idx" ON "CampaignPage"("status", "startsAt");

-- CreateIndex
CREATE INDEX "CampaignPage_status_endsAt_idx" ON "CampaignPage"("status", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPageRevision_pageId_number_key" ON "CampaignPageRevision"("pageId", "number");

-- CreateIndex
CREATE INDEX "CampaignPageAsset_ownerKey_createdAt_idx" ON "CampaignPageAsset"("ownerKey", "createdAt");

-- CreateIndex
CREATE INDEX "CampaignPageAsset_deleteAfter_idx" ON "CampaignPageAsset"("deleteAfter");

-- CreateIndex
CREATE INDEX "CampaignPageReview_outcome_dueAt_idx" ON "CampaignPageReview"("outcome", "dueAt");

-- CreateIndex
CREATE INDEX "CampaignPageReview_pageId_createdAt_idx" ON "CampaignPageReview"("pageId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPagePlacement_code_key" ON "CampaignPagePlacement"("code");

-- CreateIndex
CREATE INDEX "CampaignPagePlacement_pageId_idx" ON "CampaignPagePlacement"("pageId");

-- CreateIndex
CREATE INDEX "CampaignPageEvent_pageId_kind_createdAt_idx" ON "CampaignPageEvent"("pageId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "CampaignPageEvent_pageId_day_idx" ON "CampaignPageEvent"("pageId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignAiUsage_ownerKey_month_kind_key" ON "CampaignAiUsage"("ownerKey", "month", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPageCredit_checkoutSessionId_key" ON "CampaignPageCredit"("checkoutSessionId");

-- CreateIndex
CREATE INDEX "CampaignPageCredit_ownerKey_status_idx" ON "CampaignPageCredit"("ownerKey", "status");

-- AddForeignKey
ALTER TABLE "CampaignPage" ADD CONSTRAINT "CampaignPage_creatorUserId_fkey" FOREIGN KEY ("creatorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPage" ADD CONSTRAINT "CampaignPage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "BusinessWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPage" ADD CONSTRAINT "CampaignPage_creditId_fkey" FOREIGN KEY ("creditId") REFERENCES "CampaignPageCredit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageRevision" ADD CONSTRAINT "CampaignPageRevision_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CampaignPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageAsset" ADD CONSTRAINT "CampaignPageAsset_creatorUserId_fkey" FOREIGN KEY ("creatorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageAsset" ADD CONSTRAINT "CampaignPageAsset_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "BusinessWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageAsset" ADD CONSTRAINT "CampaignPageAsset_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CampaignPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageReview" ADD CONSTRAINT "CampaignPageReview_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CampaignPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPagePlacement" ADD CONSTRAINT "CampaignPagePlacement_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CampaignPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageEvent" ADD CONSTRAINT "CampaignPageEvent_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CampaignPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageEvent" ADD CONSTRAINT "CampaignPageEvent_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "CampaignPagePlacement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignAiUsage" ADD CONSTRAINT "CampaignAiUsage_creatorUserId_fkey" FOREIGN KEY ("creatorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignAiUsage" ADD CONSTRAINT "CampaignAiUsage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "BusinessWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageCredit" ADD CONSTRAINT "CampaignPageCredit_creatorUserId_fkey" FOREIGN KEY ("creatorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignPageCredit" ADD CONSTRAINT "CampaignPageCredit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "BusinessWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

