-- Wrong entries per account verification code. The code column ("demoCode") now holds an HMAC of the code.
ALTER TABLE "EmailChallenge" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
