-- Extra campaign pages are paid on the buyer's country gateway; a pending credit waits for that gateway.
ALTER TABLE "CampaignPageCredit" ADD COLUMN "gateway" TEXT NOT NULL DEFAULT 'stripe';
