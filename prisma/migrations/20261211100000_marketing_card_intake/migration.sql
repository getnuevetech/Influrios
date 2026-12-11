-- CreateTable
CREATE TABLE "MarketingCardDraft" (
    "id" TEXT NOT NULL,
    "guestKeyHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL DEFAULT '',
    "displayName" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "avatarUrl" TEXT NOT NULL DEFAULT '',
    "specialty" TEXT NOT NULL DEFAULT '',
    "locationCity" TEXT NOT NULL DEFAULT '',
    "locationCountry" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCardDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingAccount" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'influencer',
    "email" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',
    "stage" TEXT NOT NULL DEFAULT 'temporary',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "deleteAfter" TIMESTAMP(3) NOT NULL,
    "claimDraftId" TEXT NOT NULL DEFAULT '',
    "claimSlug" TEXT NOT NULL DEFAULT '',
    "finishStartedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingCard" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "avatarUrl" TEXT NOT NULL DEFAULT '',
    "specialty" TEXT NOT NULL DEFAULT '',
    "locationCity" TEXT NOT NULL DEFAULT '',
    "locationCountry" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'live',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingShortLink" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingShortLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingSession" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingCode" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "guestKeyHash" TEXT NOT NULL DEFAULT '',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingEmailSend" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "emailKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingEmailSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingEmailPreference" (
    "emailHash" TEXT NOT NULL,
    "reminders" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingEmailPreference_pkey" PRIMARY KEY ("emailHash")
);

-- CreateTable
CREATE TABLE "MarketingEvent" (
    "id" TEXT NOT NULL,
    "funnel" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "cardIntakeEnabled" BOOLEAN NOT NULL DEFAULT false,
    "guestDraftDays" INTEGER NOT NULL DEFAULT 7,
    "temporaryDays" INTEGER NOT NULL DEFAULT 90,
    "recoveryDays" INTEGER NOT NULL DEFAULT 30,
    "aiTimeoutMs" INTEGER NOT NULL DEFAULT 12000,
    "aiMaxTokens" INTEGER NOT NULL DEFAULT 1500,
    "aiDailyRuns" INTEGER NOT NULL DEFAULT 500,
    "reminderOfferCode" TEXT NOT NULL DEFAULT '',
    "remindersPaused" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntakeSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingCardDraft_guestKeyHash_createdAt_idx" ON "MarketingCardDraft"("guestKeyHash", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingCardDraft_ipHash_createdAt_idx" ON "MarketingCardDraft"("ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingCardDraft_expiresAt_idx" ON "MarketingCardDraft"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingAccount_emailHash_key" ON "MarketingAccount"("emailHash");

-- CreateIndex
CREATE INDEX "MarketingAccount_stage_endsAt_idx" ON "MarketingAccount"("stage", "endsAt");

-- CreateIndex
CREATE INDEX "MarketingAccount_deleteAfter_idx" ON "MarketingAccount"("deleteAfter");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCard_accountId_key" ON "MarketingCard"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCard_name_key" ON "MarketingCard"("name");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingShortLink_cardId_key" ON "MarketingShortLink"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingShortLink_slug_key" ON "MarketingShortLink"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSession_tokenHash_key" ON "MarketingSession"("tokenHash");

-- CreateIndex
CREATE INDEX "MarketingSession_accountId_idx" ON "MarketingSession"("accountId");

-- CreateIndex
CREATE INDEX "MarketingCode_purpose_subjectId_createdAt_idx" ON "MarketingCode"("purpose", "subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingCode_emailHash_createdAt_idx" ON "MarketingCode"("emailHash", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingCode_expiresAt_idx" ON "MarketingCode"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingEmailSend_accountId_emailKey_key" ON "MarketingEmailSend"("accountId", "emailKey");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingEvent_dedupeKey_key" ON "MarketingEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "MarketingEvent_funnel_eventType_createdAt_idx" ON "MarketingEvent"("funnel", "eventType", "createdAt");

-- AddForeignKey
ALTER TABLE "MarketingCardDraft" ADD CONSTRAINT "MarketingCardDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCard" ADD CONSTRAINT "MarketingCard_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingShortLink" ADD CONSTRAINT "MarketingShortLink_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "MarketingCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingSession" ADD CONSTRAINT "MarketingSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingEmailSend" ADD CONSTRAINT "MarketingEmailSend_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

