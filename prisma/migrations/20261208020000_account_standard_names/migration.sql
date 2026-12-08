-- Influrios account standard: Collaboration, Subscription, Operations, Tax.
-- "Holding" was the Collaboration account and "Collection" the Subscription account.
UPDATE "PlatformGatewayAccount" SET "role" = 'COLLABORATION' WHERE "role" = 'HOLDING';
UPDATE "PlatformGatewayAccount" SET "role" = 'SUBSCRIPTION' WHERE "role" = 'COLLECTION';
UPDATE "MoneyMovement" SET "fromRole" = 'COLLABORATION' WHERE "fromRole" = 'HOLDING';
UPDATE "MoneyMovement" SET "toRole" = 'COLLABORATION' WHERE "toRole" = 'HOLDING';
UPDATE "MoneyMovement" SET "fromRole" = 'SUBSCRIPTION' WHERE "fromRole" = 'COLLECTION';
UPDATE "MoneyMovement" SET "toRole" = 'SUBSCRIPTION' WHERE "toRole" = 'COLLECTION';
UPDATE "GatewayReconciliation" SET "wallet" = 'SUBSCRIPTION' WHERE "wallet" = 'COLLECTION';
