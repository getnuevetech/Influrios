-- Country deal rules are gone: the review window and revisions are the same in every country, and Influrios never
-- uses the word escrow (the gateway holds deal money).
ALTER TABLE "CollaborationJurisdiction" DROP COLUMN "reviewWindowHours",
DROP COLUMN "maxRevisions";
UPDATE "CollaborationJurisdiction" SET "escrowTermAllowed" = false;
