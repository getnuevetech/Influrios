-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "demoAccountsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MarketingDemoProfile" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "seedKey" TEXT,
    "displayName" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "bio" TEXT NOT NULL DEFAULT '',
    "specialties" TEXT[],
    "city" TEXT NOT NULL DEFAULT '',
    "country" TEXT NOT NULL,
    "languages" TEXT[],
    "socials" JSONB NOT NULL DEFAULT '[]',
    "offer" TEXT NOT NULL DEFAULT '',
    "need" TEXT NOT NULL DEFAULT '',
    "budgetMin" INTEGER NOT NULL DEFAULT 0,
    "budgetMax" INTEGER NOT NULL DEFAULT 0,
    "avatarSeed" TEXT NOT NULL DEFAULT '',
    "imageUrl" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'active',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingDemoProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketingDemoProfile_seedKey_key" ON "MarketingDemoProfile"("seedKey");

-- CreateIndex
CREATE INDEX "MarketingDemoProfile_kind_status_idx" ON "MarketingDemoProfile"("kind", "status");

