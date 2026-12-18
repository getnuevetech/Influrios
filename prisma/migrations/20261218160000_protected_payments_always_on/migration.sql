-- Deal money is always held by the country's own gateway, so a Live country (route On + gateway) takes
-- protected deals without a separate switch. Turn the flag on everywhere and make it the default.
ALTER TABLE "CollaborationJurisdiction" ALTER COLUMN "protectedPaymentsEnabled" SET DEFAULT true;
UPDATE "CollaborationJurisdiction" SET "protectedPaymentsEnabled" = true WHERE "protectedPaymentsEnabled" = false;
