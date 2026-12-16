-- Plan-based fees: a fee rule can apply only to payers on one plan. Every existing rule applies to any plan.
ALTER TABLE "CollaborationFeeRule" ADD COLUMN "payerPlan" TEXT NOT NULL DEFAULT '*';
