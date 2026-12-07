-- Manual sanctions review: document views, per-match findings and a second-admin approval.
ALTER TABLE "MarketplaceSettings" ADD COLUMN "sanctionsSecondApproval" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "KycDocumentView" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KycDocumentView_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "KycDocumentView_documentId_actor_idx" ON "KycDocumentView"("documentId", "actor");

CREATE TABLE "SanctionsReview" (
    "id" TEXT NOT NULL,
    "creatorSlug" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "findingsJson" JSONB NOT NULL,
    "documentsViewedJson" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "reviewer" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approver" TEXT NOT NULL DEFAULT '',
    "approvedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "SanctionsReview_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SanctionsReview_creatorSlug_status_idx" ON "SanctionsReview"("creatorSlug", "status");
