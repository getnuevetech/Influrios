-- Bumped to end every signed-in session (password change or reset, suspension, sign out of all devices).
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
