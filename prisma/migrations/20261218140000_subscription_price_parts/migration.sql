-- Subscriptions keep the Pricing table parts per period: the passed-on gateway fee and the extras that move to Operations.
ALTER TABLE "SubscriptionState" ADD COLUMN IF NOT EXISTS "feeCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionState" ADD COLUMN IF NOT EXISTS "opsCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionCharge" ADD COLUMN IF NOT EXISTS "feeCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionCharge" ADD COLUMN IF NOT EXISTS "opsCents" INTEGER NOT NULL DEFAULT 0;
