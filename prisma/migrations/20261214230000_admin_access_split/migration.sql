-- Admin access split (Dec 2026). Narrower permissions are granted once to roles that held the broader one,
-- so no admin loses access on release. Super Admin and the other system roles are rewritten from code on boot.

-- Campaign pages leave Marketing.
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['marketing.accounts', 'campaign_pages.view', 'campaign_pages.review', 'campaign_pages.manage']::text[])) WHERE "system" = false AND 'marketing.edit' = ANY("permissions");
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['campaign_pages.view']::text[])) WHERE "system" = false AND 'marketing.view' = ANY("permissions");

-- Accounts export and the test data clean-up.
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['accounts.export']::text[])) WHERE "system" = false AND 'accounts.view' = ANY("permissions");
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['accounts.export', 'accounts.cleanup']::text[])) WHERE "system" = false AND 'accounts.edit' = ANY("permissions");

-- KYC documents: anyone who could open the KYC page could open the files.
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['kyc.documents']::text[])) WHERE "system" = false AND EXISTS (SELECT 1 FROM unnest("permissions") AS p WHERE p LIKE 'kyc.%');

-- Confirming plan payments.
UPDATE "AdminRole" SET "permissions" = ARRAY(SELECT DISTINCT unnest("permissions" || ARRAY['billing.confirm_charges']::text[])) WHERE "system" = false AND 'billing.edit' = ANY("permissions");

-- payments.view / payments.manage guarded nothing.
UPDATE "AdminRole" SET "permissions" = array_remove(array_remove("permissions", 'payments.view'), 'payments.manage');
