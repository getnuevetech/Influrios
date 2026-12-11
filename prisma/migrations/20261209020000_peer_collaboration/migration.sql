-- Paired collaborations between 2–3 influencers: valued only, fees shared by the members.
CREATE TABLE "PeerCollaboration" (
    "id" TEXT NOT NULL,
    "pairingId" TEXT,
    "title" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL,
    "valueCents" INTEGER NOT NULL,
    "valueBasis" TEXT NOT NULL DEFAULT 'minimum',
    "splitSource" TEXT NOT NULL DEFAULT 'audience',
    "proposedSplitJson" JSONB,
    "feesJson" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'signing',
    "contractId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PeerCollaboration_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PeerCollaboration_status_createdAt_idx" ON "PeerCollaboration"("status", "createdAt");
CREATE INDEX "PeerCollaboration_pairingId_idx" ON "PeerCollaboration"("pairingId");

CREATE TABLE "PeerCollaborationMember" (
    "id" TEXT NOT NULL,
    "peerCollaborationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "userId" TEXT,
    "displayName" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "audience" INTEGER NOT NULL DEFAULT 0,
    "shareBps" INTEGER NOT NULL DEFAULT 0,
    "role" TEXT NOT NULL DEFAULT '',
    "splitAccepted" BOOLEAN,
    "chargeCents" INTEGER NOT NULL DEFAULT 0,
    "taxCents" INTEGER NOT NULL DEFAULT 0,
    "gateway" TEXT NOT NULL DEFAULT '',
    "paymentRef" TEXT NOT NULL DEFAULT '',
    "signedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    CONSTRAINT "PeerCollaborationMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PeerCollaborationMember_peerCollaborationId_slug_key" ON "PeerCollaborationMember"("peerCollaborationId", "slug");
CREATE INDEX "PeerCollaborationMember_userId_idx" ON "PeerCollaborationMember"("userId");
CREATE INDEX "PeerCollaborationMember_paymentRef_idx" ON "PeerCollaborationMember"("paymentRef");
ALTER TABLE "PeerCollaborationMember" ADD CONSTRAINT "PeerCollaborationMember_peerCollaborationId_fkey" FOREIGN KEY ("peerCollaborationId") REFERENCES "PeerCollaboration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
